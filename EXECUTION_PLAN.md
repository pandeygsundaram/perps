# ⚡ Perp-Rust: Anti-Procrastination Execution Plan & Architecture Guide

This document is your single source of truth to complete the perpetual exchange backend. It contains architectural notes, table design rationale, calculation formulas, order type flows, the shared DB library pattern, and an actionable checkbox sprint list.

---

## 🧭 Ordered Roadmap

Execution sequence:
1. **Shared Database Crate (`libs/db`) & Schema Migrations**
2. **DB Poller (`db-poller`) Service**
3. **API Server (`api-server`) & Request Loopback**
4. **Matching Engine (`matching-engine`) Core & Channels**
5. **Market Maker (`marketmaker`) Liquidity Bot**

---

## 📐 Core Architecture & Design Notes

### 1. Shared DB Library Crate (`libs/db`) & Typed Entities
- **Why a shared library (`libs/db`)?**:
  - In a multi-crate workspace, having both `api-server` and `db-poller` write their own SQL queries causes duplicated code, missing types, and runtime bugs.
  - By placing your database connection and typed entity queries in `libs/db`, both `api-server` and `db-poller` simply import `db` and call strongly-typed Rust methods:
    ```rust
    // In api-server or db-poller:
    let pool = db::get_connection().await;
    db::orders::create_order(&pool, new_order).await?;
    db::fills::record_fill(&pool, fill_data).await?;
    ```
- **The "Prisma Experience" in Rust (SeaORM / Typed Entities)**:
  - Raw `sqlx` returns untyped `PgRow` where you must manually extract `row.get("field")`.
  - With **SeaORM** (or typed Sea-Query models built on SQLx):
    - Models are 100% typed structs with full IDE autocomplete.
    - No writing raw SQL strings for everyday CRUD.
    - Querying is fluent like Prisma:
      ```rust
      let open_orders = Order::find()
          .filter(orders::Column::UserId.eq(user_id))
          .filter(orders::Column::Status.eq("OPEN"))
          .all(&db).await?;
      ```

```
perp-rust/
├── libs/
│   ├── shared-types/
│   ├── redis-client/
│   └── db/                       <-- Shared Database Crate
│       ├── Cargo.toml
│       └── src/
│           ├── lib.rs            <-- Exports connection pool & query methods
│           ├── connection.rs     <-- PgPool / DatabaseConnection setup
│           ├── entities/         <-- Typed models (users, orders, fills, transactions)
│           │   ├── mod.rs
│           │   ├── users.rs
│           │   ├── orders.rs
│           │   ├── fills.rs
│           │   └── transactions.rs
│           └── services/         <-- High-level reusable DB methods
│               ├── user_repo.rs
│               ├── order_repo.rs
│               ├── fill_repo.rs
│               └── tx_repo.rs
├── api-server/                   <-- Depends on libs/db
└── db-poller/                    <-- Depends on libs/db
```

---

### 2. Unified `transactions` Table vs Separate Tables
- **The Verdict**: **Use a single unified `transactions` (Ledger) table** for all user balance movements, supplemented with optional context columns (`market`, `reference_id`, `notes`).
- **Why**: In financial exchanges, user balance tracking requires a single immutable append-only ledger. If users want to view their "Account Statement" / "Wallet History", querying a single table sorted by `created_at` avoids expensive 6-table `UNION ALL` queries across onramps, offramps, funding, liquidations, and trades.
- **Handling ADL & Liquidations**: When a liquidation or ADL happens, it produces:
  1. A `fills` record (the forced trade closing the position).
  2. A `transactions` record (`LIQUIDATION` or `ADL`) recording the realized PnL loss, liquidation fee deduction, and updated account equity.
- **Handling Funding Rates**: Hourly or 8-hour funding payments insert a single `transactions` row per user (`type = 'FUNDING_FEE'`), where `amount` is positive (received) or negative (paid), and `reference_id` points to the funding event ID.

---

### 3. DB Poller Calculations & TimescaleDB OHLCV Pipeline
- **Role of DB Poller**: Consumes `engine:events` stream in Redis via consumer group (`XREADGROUP`). It never blocks the matching engine and ensures durable Postgres/TimescaleDB writes.
- **Calculations performed by DB Poller**:
  - **Orders**: Computes remaining quantity (`remaining_qty = qty - filled_qty`) and updates status (`OPEN` $\to$ `PARTIALLY_FILLED` $\to$ `FILLED`).
  - **User Realized PnL & Balance Reconciliation**: Verifies that delta amounts match `balance_after - balance_before` before inserting into `transactions`.
- **TimescaleDB OHLCV Generation**:
  - **Approach 1 (Recommended - Database Native)**: DB Poller inserts raw trade ticks into a Timescale hypertable `trade_ticks (time, market, price, volume)`. TimescaleDB **Continuous Aggregates** automatically compute 1s, 1m, 5m, 1h OHLCV buckets in real-time with zero extra worker math.
  - **Approach 2 (In-Memory Aggregator in Poller)**: If computing in Rust before writing to a `candles` table:
    - Bucket start: `bucket = timestamp - (timestamp % interval_ms)`.
    - Maintain an in-memory map `HashMap<(Market, Interval), Candle>`.
    - For each fill:
      - `open`: set to fill price on new bucket start.
      - `high`: `max(current_high, fill_price)`.
      - `low`: `min(current_low, fill_price)`.
      - `close`: fill price (latest).
      - `volume`: `current_volume + fill_qty`.
    - Flush candles to Postgres every time a bucket timestamp rolls over.

---

### 4. Order Types & Engine Flow

| Order Type | Margin Check | Orderbook Insertion | Immediate Execution | Cancellation / Rejection Rules |
| :--- | :--- | :--- | :--- | :--- |
| **LIMIT** | Locks initial margin: `(price * qty) / leverage` | Inserted into `book.bids` or `book.asks` if resting | Runs `try_match()`; executes if crosses existing book | Sits until matched or cancelled |
| **MARKET** | Locks max margin based on `reference_price * (1 + slippage)` | **Never inserted into book** | Immediately calls `market_order_sweep()` against opposite side | Unfilled qty is cancelled immediately (IOC) |
| **POST-ONLY** | Locks normal limit margin | Inserted into book only if `price < lowest_ask` (for buys) | **Never executes immediately** | If placing would immediately cross opposite side, **reject immediately** without locking margin |
| **REDUCE-ONLY** | **Requires 0 additional margin** (only closes risk) | Can sit on book if limit price is away from market | Matches against opposite side to reduce open position | If open position is 0 or order size > position size, engine **rejects or trims qty** to match open position |
| **TRIGGER (TP/SL)** | 0 margin until triggered | Stored in engine `TriggerRegistry`, not in the main book | When `mark_price` crosses `trigger_price`, converted into Limit or Market order | Cancelled if user closes position before trigger fires |

#### Engine Execution Lifecycle:
```
Incoming Command (CreateOrder)
       │
       ├── Is REDUCE-ONLY?
       │     ├── Yes ── Validate User has open position in opposite direction.
       │     │          Clamp order qty <= position size. Margin required = 0.
       │     └── No  ── Validate available balance >= margin. Lock margin.
       │
       ├── Is MARKET?
       │     └── Sweep book up to max slippage. Release unspent margin. Return fills.
       │
       ├── Is POST-ONLY?
       │     ├── Would cross book? ──> REJECT (Cannot take liquidity).
       │     └── Resting only      ──> Insert into book.
       │
       └── Normal LIMIT?
             └── Sweep matching orders via try_match().
                 If remaining qty > 0, insert remaining into book.
```

---

## 🗄️ PostgreSQL Database Schema

Run this migration to establish your 4 core tables:

```sql
-- Enums
CREATE TYPE order_side AS ENUM ('LONG', 'SHORT');
CREATE TYPE order_type AS ENUM ('LIMIT', 'MARKET');
CREATE TYPE order_status AS ENUM ('OPEN', 'PARTIALLY_FILLED', 'FILLED', 'CANCELLED', 'REJECTED');
CREATE TYPE transaction_type AS ENUM (
    'ONRAMP',
    'OFFRAMP',
    'TRADE_FEE',
    'REALIZED_PNL',
    'FUNDING_PAYMENT',
    'FUNDING_DEDUCTION',
    'LIQUIDATION',
    'ADL'
);

-- 1. Users
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    password TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Orders
CREATE TABLE IF NOT EXISTS orders (
    id VARCHAR(64) PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    market VARCHAR(32) NOT NULL,
    side order_side NOT NULL,
    type order_type NOT NULL,
    price BIGINT NOT NULL,
    qty BIGINT NOT NULL,
    filled_qty BIGINT NOT NULL DEFAULT 0,
    status order_status NOT NULL DEFAULT 'OPEN',
    reduce_only BOOLEAN NOT NULL DEFAULT FALSE,
    post_only BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_orders_user ON orders(user_id);
CREATE INDEX idx_orders_market_status ON orders(market, status);

-- 3. Fills
CREATE TABLE IF NOT EXISTS fills (
    id VARCHAR(64) PRIMARY KEY,
    market VARCHAR(32) NOT NULL,
    taker_id INTEGER NOT NULL REFERENCES users(id),
    maker_id INTEGER NOT NULL REFERENCES users(id),
    taker_order_id VARCHAR(64) NOT NULL REFERENCES orders(id),
    maker_order_id VARCHAR(64) NOT NULL REFERENCES orders(id),
    side order_side NOT NULL,
    price BIGINT NOT NULL,
    qty BIGINT NOT NULL,
    fee BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_fills_users ON fills(taker_id, maker_id);

-- 4. Unified Transactions (Ledger)
CREATE TABLE IF NOT EXISTS transactions (
    id VARCHAR(64) PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    market VARCHAR(32), -- NULL for deposit/withdrawal
    type transaction_type NOT NULL,
    amount BIGINT NOT NULL, -- positive = credit, negative = debit
    balance_after BIGINT NOT NULL,
    reference_id VARCHAR(64), -- points to fill_id, funding_id, or external tx hash
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_tx_user ON transactions(user_id);

-- 5. Timescale Hypertable for Fills/Candles (Optional / Timescale)
CREATE TABLE IF NOT EXISTS trade_ticks (
    time TIMESTAMPTZ NOT NULL,
    market VARCHAR(32) NOT NULL,
    price BIGINT NOT NULL,
    volume BIGINT NOT NULL
);
-- SELECT create_hypertable('trade_ticks', 'time', if_not_exists => TRUE);
```

---

## 📋 Anti-Procrastination Sprint Checklist

Work strictly down this list in order.

### Phase 0: Shared Database Library (`libs/db`) & Entities
- [ ] **Create `libs/db` crate**:
  - Add to root `Cargo.toml` members: `"libs/db"`.
  - Add SeaORM / SQLx dependencies in `libs/db/Cargo.toml`.
- [ ] **Define Entities in `libs/db/src/entities/`**:
  - [ ] `users.rs`: Model with `id`, `username`, `name`, `password`, `created_at`.
  - [ ] `orders.rs`: Model with `id`, `user_id`, `market`, `side`, `type`, `price`, `qty`, `filled_qty`, `status`, `reduce_only`, `post_only`.
  - [ ] `fills.rs`: Model with `id`, `market`, `taker_id`, `maker_id`, `taker_order_id`, `maker_order_id`, `price`, `qty`, `fee`.
  - [ ] `transactions.rs`: Model with `id`, `user_id`, `market`, `type`, `amount`, `balance_after`, `reference_id`, `created_at`.
- [ ] **Export High-Level Service Methods in `libs/db/src/lib.rs`**:
  - `pub async fn get_db_pool() -> DatabaseConnection` (or `PgPool`)
  - `pub async fn find_user_by_username(db, username)`
  - `pub async fn create_user(db, new_user)`
  - `pub async fn upsert_order(db, order_data)`
  - `pub async fn record_fill_and_update_orders(db, fill_data)` (transactional)
  - `pub async fn record_transaction(db, tx_data)`
  - `pub async fn get_user_open_orders(db, user_id, market)`
  - `pub async fn get_user_fills(db, user_id)`

---

### Phase 1: DB Poller (`db-poller`)
- [ ] **Add `libs/db` Dependency**: Add `db = { path = "../libs/db" }` to `db-poller/Cargo.toml`.
- [ ] **Redis Stream Connection**: Initialize consumer group on `engine:events`:
  ```rust
  let _: Result<(), _> = con.xgroup_create_mkstream("engine:events", "db_poller_group", "$").await;
  ```
- [ ] **Consumer Polling Loop**: Read messages using `XREADGROUP GROUP db_poller_group poller_1 COUNT 50 BLOCK 2000 STREAMS engine:events >`.
- [ ] **Call Typed `db` Methods in Event Handlers**:
  - [ ] `EngineEventType::Order`: Call `db::upsert_order(&db, order)`.
  - [ ] `EngineEventType::Fill`: Call `db::record_fill_and_update_orders(&db, fill)`.
  - [ ] `EngineEventType::Onramp` & `Offramp`: Call `db::record_transaction(&db, tx)`.
  - [ ] `EngineEventType::FundingPayment`: Call `db::record_transaction(&db, tx)`.
  - [ ] `EngineEventType::Liquidation` & `Adl`: Call `db::record_transaction(&db, tx)`.
  - [ ] `EngineEventType::Candle` or Trade Ticks: Write to `trade_ticks` for Timescale aggregation.
- [ ] **Ack Stream**: Call `XACK engine:events db_poller_group <msg_id>` after DB commit.
- [ ] **Verify**: Run `cargo run -p db-poller` and check that it waits on `engine:events` without panic.

---

### Phase 2: API Server (`api-server`)
- [ ] **Add `libs/db` Dependency**: Add `db = { path = "../libs/db" }` to `api-server/Cargo.toml`.
- [ ] **Fix Route & State Setup**:
  - In `api-server/src/routes/balance_routes.rs`, import `axum::routing::get` and correct route syntax.
  - In `api-server/src/routes/mod.rs`, wire state to use `db::DbConn` (or `PgPool`).
- [ ] **Build Request-Reply Loopback (`api-server/src/utils/loopback.rs`)**:
  - [ ] Implement `PendingRequests`:
    ```rust
    pub static PENDING_REQUESTS: Lazy<DashMap<String, tokio::sync::oneshot::Sender<serde_json::Value>>> = Lazy::new(DashMap::new);
    ```
  - [ ] Background ACK Listener: Spawn task subscribing to Redis PubSub `engine:acks`. Extracts `request_id` and fires `sender.send(data)`.
  - [ ] Request Dispatcher:
    - Generate `request_id = Uuid::new_v4().to_string()`.
    - Register oneshot channel in `PENDING_REQUESTS`.
    - `XADD` to `engine:commands`.
    - Wait on receiver with `tokio::time::timeout(Duration::from_secs(5), rx)`.
- [ ] **Auth Endpoints (`auth_handler.rs`, `auth_service.rs`)**:
  - [ ] `POST /signup`: Call `db::create_user()`, hash password, return JWT.
  - [ ] `POST /login`: Call `db::find_user_by_username()`, verify password, return JWT.
- [ ] **Balance Endpoints (`balance_handler.rs`)**:
  - [ ] `POST /balance/onramp`: Dispatch `AddBalance` via loopback, return updated balance.
  - [ ] `GET /balance/equity`: Dispatch `GetBalance` via loopback, return user balance.
- [ ] **Order Endpoints (`order_handler.rs`)**:
  - [ ] `POST /orders`: Parse side, type, price, qty, post_only, reduce_only $\to$ dispatch `CreateOrder` via loopback.
  - [ ] `DELETE /orders/:id`: Dispatch `CancelOrder` via loopback.
  - [ ] `GET /orders/open/:market`: Call `db::get_user_open_orders()`.
  - [ ] `GET /fills`: Call `db::get_user_fills()`.
- [ ] **Verify**: Start API server with `cargo run -p perp-rust` and test `POST /signup` and `POST /login`.

---

### Phase 3: Matching Engine (`matching-engine`)
- [ ] **Fix Compiler Errors in `settlement.rs`**:
  - Clean up double import of `Sender` (`std::sync::mpsc` vs `tokio::sync::mpsc`).
  - Remove spurious `.await` on lines 88, 121, 133, 164, 239, 289.
- [ ] **Unify Redis Channels in `dispatcher.rs`**:
  - Read from stream `"engine:commands"` (replace `"mystream"`).
  - Use consumer group `"engine_group"`.
  - Publish ACKs to pubsub `"engine:acks"` with dynamic `request_id` (replace `"mychannel"`).
- [ ] **Market Worker Matching Integration (`markets/markets.rs`)**:
  - [ ] **Post-Only check**: If `post_only` is true:
    - If Buy and `price >= best_ask` $\to$ reject command immediately.
    - If Sell and `price <= best_bid` $\to$ reject command immediately.
  - [ ] **Reduce-Only check**: Validate user has existing position; clamp order size $\le$ position size.
  - [ ] **Limit orders**: Add to `book.bids` or `book.asks`, call `try_match()`, forward fills to `fills_processor`.
  - [ ] **Market orders**: Call `market_order_sweep()`, forward fills to `fills_processor`.
  - [ ] **Cancel order**: Remove order by ID from price level, adjust `total_qty`, refund locked margin.
- [ ] **Fills Processor (`fills_processor.rs`)**:
  - Receive fills from market workers.
  - Update buyer and seller positions and locked margin.
  - `XADD` fill event and order updates to `engine:events` (for `db-poller`).
  - `PUBLISH` trade event to `trades.<market>` (for `ws-server`).
- [ ] **Verify**: Run `cargo check -p matching-engine` and pass unit tests in `matching-engine/src/test.rs`.

---

### Phase 4: Market Maker Service (`marketmaker`)
- [ ] **Create Market Maker Package**:
  - Add `marketmaker` crate to workspace in `Cargo.toml`.
  - Add dependencies: `tokio`, `redis`, `reqwest`, `serde`, `serde_json`, `uuid`, `rand`.
- [ ] **Read Fair Index Price**:
  - Read latest prices from Redis stream `price_events` (published by `price-feed`).
- [ ] **Quote Grid Generation**:
  - Every 500ms for active markets (`BTCUSDT`, `ETHUSDT`, `SOLUSDC`):
    - Retrieve latest price $P$.
    - Cancel previous round orders.
    - Post 3 Limit Bids at: $P \times 0.999$, $P \times 0.998$, $P \times 0.997$.
    - Post 3 Limit Asks at: $P \times 1.001$, $P \times 1.002$, $P \times 1.003$.
    - Send `CreateOrder` commands with `user_id = 1` (designated MM account) to `engine:commands`.
- [ ] **Random Volume Generator**:
  - Every 3–5 seconds, fire a small randomized Market Order (`qty = 0.01 - 0.05 BTC`) to cross the spread and trigger live fills.
- [ ] **Verify**: Run `cargo run -p marketmaker` and watch trades stream through `ws-server` and persist in `db-poller`.

---

## ⚡ Quick Sanity Commands

```bash
# 1. Check workspace compilation
cargo check --workspace

# 2. Run seed script to push realistic commands to engine
cargo run --bin seeder

# 3. Start services in order:
cargo run -p price-feed       # Terminal 1: Binance price pipeline
cargo run -p matching-engine  # Terminal 2: Engine + workers
cargo run -p db-poller        # Terminal 3: Event ingestion to Postgres
cargo run -p ws-server        # Terminal 4: WebSocket fan-out
cargo run -p perp-rust        # Terminal 5: Axum API server
cargo run -p marketmaker      # Terminal 6: Liquidity & trades bot
```

---

## 🦀 SeaORM Practical Crash Course (The "Prisma for Rust" Guide)

SeaORM is an async ORM built on top of SQLx. It gives you 100% strongly-typed models, autocomplete, query building, and relational joins without writing raw SQL strings.

---

### 1. The Core Mental Model (Prisma $\leftrightarrow$ SeaORM)

| Concept | Prisma equivalent | SeaORM Concept | What it is / How you use it |
| :--- | :--- | :--- | :--- |
| **Table Gateway** | `prisma.user` | `Entity` (`user::Entity`) | The entry point for all queries (`User::find()`, `User::insert()`) |
| **Row Type (Read)** | `User` (generated type) | `Model` (`user::Model`) | Immutable struct returned from queries (`user.id`, `user.username`) |
| **Row Type (Write)** | `Prisma.UserCreateInput` | `ActiveModel` (`user::ActiveModel`) | Mutable struct used to **insert** or **update**. Fields are wrapped in `Set(...)` or `NotSet` |
| **Columns** | `"status"` (string) | `Column` enum (`user::Column::Status`) | Type-safe enum of all columns for `.filter()`, `.order_by()`, etc. |
| **Primary Key** | `@id` | `PrimaryKey` enum | Automatically managed by `#[sea_orm(primary_key)]` |

#### The `ActiveValue::Set` Rule:
- When reading from the database, you receive a `Model` (plain fields: `i32`, `String`, etc.).
- When inserting or updating, you use an `ActiveModel`. Every field you want to change must be wrapped in `Set(val)`. Fields you don't want to change (like autoincrement `id`) are left as `NotSet`.

```rust
use sea_orm::ActiveValue::{NotSet, Set};

let new_user = user::ActiveModel {
    id: NotSet, // Database generates this via SERIAL
    username: Set("sundaram".to_string()),
    name: Set("Sundaram Pandey".to_string()),
    password: Set(hashed_pwd),
    created_at: Set(chrono::Utc::now().into()),
};
```

---

### 2. Dependencies Setup (`libs/db/Cargo.toml`)

```toml
[package]
name = "db"
version = "0.1.0"
edition = "2024"

[dependencies]
sea-orm = { version = "1.1", features = [
    "sqlx-postgres",
    "runtime-tokio-rustls",
    "macros",
    "with-chrono",
    "with-json",
    "with-uuid"
] }
tokio = { workspace = true }
chrono = { version = "0.4", features = ["serde"] }
serde = { workspace = true }
serde_json = { workspace = true }
uuid = { workspace = true }
```

---

### 3. Database Connection Setup (`libs/db/src/connection.rs`)

```rust
use sea_orm::{ConnectOptions, Database, DatabaseConnection, DbErr};
use std::time::Duration;

pub async fn establish_connection() -> Result<DatabaseConnection, DbErr> {
    let db_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://postgres:postgres@localhost:5432/perp_db".to_string());

    let mut opt = ConnectOptions::new(db_url);
    opt.max_connections(20)
       .min_connections(5)
       .connect_timeout(Duration::from_secs(8))
       .acquire_timeout(Duration::from_secs(8))
       .idle_timeout(Duration::from_secs(300))
       .sqlx_logging(false); // set true to log all SQL queries

    Database::connect(opt).await
}
```

---

### 4. Defining Entities & Postgres Enums for Perp-Rust

#### A. Custom Postgres Enums (`entities/enums.rs`)
SeaORM maps Postgres ENUM types effortlessly using `DeriveActiveEnum`:

```rust
use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, EnumIter, DeriveActiveEnum, Serialize, Deserialize)]
#[sea_orm(rs_type = "String", db_type = "Enum", enum_name = "order_side")]
pub enum OrderSide {
    #[sea_orm(string_value = "LONG")]
    Long,
    #[sea_orm(string_value = "SHORT")]
    Short,
}

#[derive(Debug, Clone, PartialEq, Eq, EnumIter, DeriveActiveEnum, Serialize, Deserialize)]
#[sea_orm(rs_type = "String", db_type = "Enum", enum_name = "order_type")]
pub enum OrderType {
    #[sea_orm(string_value = "LIMIT")]
    Limit,
    #[sea_orm(string_value = "MARKET")]
    Market,
}

#[derive(Debug, Clone, PartialEq, Eq, EnumIter, DeriveActiveEnum, Serialize, Deserialize)]
#[sea_orm(rs_type = "String", db_type = "Enum", enum_name = "order_status")]
pub enum OrderStatus {
    #[sea_orm(string_value = "OPEN")]
    Open,
    #[sea_orm(string_value = "PARTIALLY_FILLED")]
    PartiallyFilled,
    #[sea_orm(string_value = "FILLED")]
    Filled,
    #[sea_orm(string_value = "CANCELLED")]
    Cancelled,
    #[sea_orm(string_value = "REJECTED")]
    Rejected,
}

#[derive(Debug, Clone, PartialEq, Eq, EnumIter, DeriveActiveEnum, Serialize, Deserialize)]
#[sea_orm(rs_type = "String", db_type = "Enum", enum_name = "transaction_type")]
pub enum TransactionType {
    #[sea_orm(string_value = "ONRAMP")]
    Onramp,
    #[sea_orm(string_value = "OFFRAMP")]
    Offramp,
    #[sea_orm(string_value = "TRADE_FEE")]
    TradeFee,
    #[sea_orm(string_value = "REALIZED_PNL")]
    RealizedPnl,
    #[sea_orm(string_value = "FUNDING_PAYMENT")]
    FundingPayment,
    #[sea_orm(string_value = "FUNDING_DEDUCTION")]
    FundingDeduction,
    #[sea_orm(string_value = "LIQUIDATION")]
    Liquidation,
    #[sea_orm(string_value = "ADL")]
    Adl,
}
```

#### B. The `users` Entity (`entities/users.rs`)

```rust
use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize, Deserialize)]
#[sea_orm(table_name = "users")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    #[sea_orm(unique)]
    pub username: String,
    pub name: String,
    #[serde(skip_serializing)]
    pub password: String, // hashed with bcrypt or argon2
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(has_many = "super::orders::Entity")]
    Orders,
    #[sea_orm(has_many = "super::transactions::Entity")]
    Transactions,
}

impl Related<super::orders::Entity> for Entity {
    fn to() -> RelationDef {
        Relation::Orders.def()
    }
}

impl Related<super::transactions::Entity> for Entity {
    fn to() -> RelationDef {
        Relation::Transactions.def()
    }
}

impl ActiveModelBehavior for ActiveModel {}
```

#### C. The `orders` Entity (`entities/orders.rs`)

```rust
use super::enums::{OrderSide, OrderStatus, OrderType};
use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize, Deserialize)]
#[sea_orm(table_name = "orders")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: String, // UUID from engine
    pub user_id: i32,
    pub market: String,
    pub side: OrderSide,
    pub r#type: OrderType, // raw identifier since `type` is a Rust keyword
    pub price: i64,
    pub qty: i64,
    pub filled_qty: i64,
    pub status: OrderStatus,
    pub reduce_only: bool,
    pub post_only: bool,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "super::users::Entity",
        from = "Column::UserId",
        to = "super::users::Column::Id"
    )]
    User,
}

impl Related<super::users::Entity> for Entity {
    fn to() -> RelationDef {
        Relation::User.def()
    }
}

impl ActiveModelBehavior for ActiveModel {}
```

#### D. The `fills` Entity (`entities/fills.rs`)

```rust
use super::enums::OrderSide;
use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize, Deserialize)]
#[sea_orm(table_name = "fills")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: String, // fill_id / match_id UUID
    pub market: String,
    pub taker_id: i32,
    pub maker_id: i32,
    pub taker_order_id: String,
    pub maker_order_id: String,
    pub side: OrderSide, // side from taker's perspective
    pub price: i64,
    pub qty: i64,
    pub fee: i64,
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "super::users::Entity",
        from = "Column::TakerId",
        to = "super::users::Column::Id"
    )]
    Taker,
    #[sea_orm(
        belongs_to = "super::users::Entity",
        from = "Column::MakerId",
        to = "super::users::Column::Id"
    )]
    Maker,
    #[sea_orm(
        belongs_to = "super::orders::Entity",
        from = "Column::TakerOrderId",
        to = "super::orders::Column::Id"
    )]
    TakerOrder,
    #[sea_orm(
        belongs_to = "super::orders::Entity",
        from = "Column::MakerOrderId",
        to = "super::orders::Column::Id"
    )]
    MakerOrder,
}

impl ActiveModelBehavior for ActiveModel {}
```

#### E. The `transactions` Entity (`entities/transactions.rs`)

```rust
use super::enums::TransactionType;
use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize, Deserialize)]
#[sea_orm(table_name = "transactions")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: String,
    pub user_id: i32,
    pub market: Option<String>,
    pub r#type: TransactionType,
    pub amount: i64,
    pub balance_after: i64,
    pub reference_id: Option<String>,
    pub notes: Option<String>,
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "super::users::Entity",
        from = "Column::UserId",
        to = "super::users::Column::Id"
    )]
    User,
}

impl Related<super::users::Entity> for Entity {
    fn to() -> RelationDef {
        Relation::User.def()
    }
}

impl ActiveModelBehavior for ActiveModel {}
```

#### F. The `candles` Entity (`entities/candles.rs` - for TimescaleDB)

```rust
use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize, Deserialize)]
#[sea_orm(table_name = "candles")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub time: DateTimeWithTimeZone,
    #[sea_orm(primary_key)]
    pub market: String,
    #[sea_orm(primary_key)]
    pub interval: String, // "1s", "1m", "5m", "15m", "1h", "4h", "1d"
    pub open: i64,
    pub high: i64,
    pub low: i64,
    pub close: i64,
    pub volume: i64,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

---

### 5. CRUD Operations Cheat Sheet (Hands-On Code)

#### 🟢 Create (Insert)

```rust
use sea_orm::*;
use crate::entities::{users, orders, candles};

// 1. Create a User (Auth Signup)
let new_user = users::ActiveModel {
    id: NotSet, // Auto-increment SERIAL
    username: Set("alice".to_string()),
    name: Set("Alice Nakamoto".to_string()),
    password: Set(hashed_password), // e.g. bcrypt hash
    created_at: Set(chrono::Utc::now().into()),
};
let created_user: users::Model = new_user.insert(db).await?;

// 2. Single Order Insert (Prisma: prisma.orders.create({ data }))
let new_order = orders::ActiveModel {
    id: Set(uuid::Uuid::new_v4().to_string()),
    user_id: Set(created_user.id),
    market: Set("BTCUSDT".to_string()),
    side: Set(OrderSide::Long),
    r#type: Set(OrderType::Limit),
    price: Set(65_000_00),
    qty: Set(100),
    filled_qty: Set(0),
    status: Set(OrderStatus::Open),
    reduce_only: Set(false),
    post_only: Set(false),
    created_at: Set(chrono::Utc::now().into()),
    updated_at: Set(chrono::Utc::now().into()),
};
let inserted_order: orders::Model = new_order.insert(db).await?;

// 3. Save a Candlestick (TimescaleDB Ingestion from DB Poller)
let new_candle = candles::ActiveModel {
    time: Set(bucket_start_time.into()),
    market: Set("BTCUSDT".to_string()),
    interval: Set("1m".to_string()),
    open: Set(65_000_00),
    high: Set(65_200_00),
    low: Set(64_900_00),
    close: Set(65_150_00),
    volume: Set(1500),
};
let saved_candle: candles::Model = new_candle.insert(timescale_db).await?;

// 4. Bulk Insert (Prisma: prisma.orders.createMany({ data: [...] }))
orders::Entity::insert_many(vec![order1_active, order2_active])
    .exec(db)
    .await?;
```

#### 🔵 Read (Query & Filter)

```rust
use sea_orm::*;
use crate::entities::{users, orders, candles};

// 1. Find User by Username (for Login)
let user: Option<users::Model> = users::Entity::find()
    .filter(users::Column::Username.eq("alice"))
    .one(db)
    .await?;

// 2. Find Order by ID (Prisma: prisma.orders.findUnique({ where: { id } }))
let order: Option<orders::Model> = orders::Entity::find_by_id("order-uuid-123").one(db).await?;

// 3. Open Orders for a User
let open_orders: Vec<orders::Model> = orders::Entity::find()
    .filter(orders::Column::UserId.eq(1))
    .filter(orders::Column::Status.eq(OrderStatus::Open))
    .all(db)
    .await?;

// 4. Query Candlesticks for Frontend Chart (TimescaleDB)
let chart_candles: Vec<candles::Model> = candles::Entity::find()
    .filter(candles::Column::Market.eq("BTCUSDT"))
    .filter(candles::Column::Interval.eq("1m"))
    .filter(candles::Column::Time.gte(start_time))
    .filter(candles::Column::Time.lte(end_time))
    .order_by_asc(candles::Column::Time) // Oldest first for TradingView
    .limit(500)
    .all(timescale_db)
    .await?;

// 5. Count Open Orders (Prisma: prisma.orders.count({ where: { status: 'OPEN' } }))
let open_count: u64 = orders::Entity::find()
    .filter(orders::Column::Status.eq(OrderStatus::Open))
    .count(db)
    .await?;
```

#### 🟡 Update

```rust
use sea_orm::*;
use crate::entities::orders;

// Approach 1: Fetch -> Modify -> Save (Safest, triggers change tracking)
if let Some(existing_order) = orders::Entity::find_by_id(&order_id).one(db).await? {
    let mut active: orders::ActiveModel = existing_order.into(); // Convert Model -> ActiveModel
    active.filled_qty = Set(active.filled_qty.unwrap() + new_fill_qty);
    active.status = Set(OrderStatus::PartiallyFilled);
    active.updated_at = Set(chrono::Utc::now().into());

    let updated_order: orders::Model = active.update(db).await?;
}

// Approach 2: Direct Batch Update without Fetching (Prisma: prisma.orders.updateMany)
orders::Entity::update_many()
    .filter(orders::Column::Id.eq(&order_id))
    .col_expr(orders::Column::FilledQty, Expr::col(orders::Column::FilledQty).add(new_fill_qty))
    .col_expr(orders::Column::Status, Expr::value(OrderStatus::PartiallyFilled))
    .exec(db)
    .await?;
```

#### 🟣 Upsert (Insert or Update on Conflict)

```rust
use sea_orm::sea_query::OnConflict;

orders::Entity::insert(order_active)
    .on_conflict(
        OnConflict::column(orders::Column::Id)
            .update_columns([orders::Column::FilledQty, orders::Column::Status, orders::Column::UpdatedAt])
            .to_owned()
    )
    .exec(db)
    .await?;
```

#### 🔴 Delete

```rust
// 1. Delete by Primary Key
orders::Entity::delete_by_id(&order_id).exec(db).await?;

// 2. Delete Many (Prisma: prisma.orders.deleteMany)
orders::Entity::delete_many()
    .filter(orders::Column::Status.eq(OrderStatus::Cancelled))
    .exec(db)
    .await?;
```

---

### 6. Atomic Transactions (Essential for DB Poller)

When processing a `FillEvent`, you must atomically:
1. Insert the record into `fills`.
2. Update the maker order in `orders`.
3. Update the taker order in `orders`.
4. Insert fee/PnL ledger entries into `transactions`.

SeaORM handles this cleanly using `db.transaction()`:

```rust
use sea_orm::*;

pub async fn process_fill_transaction(
    db: &DatabaseConnection,
    fill_data: fills::ActiveModel,
    taker_order_id: String,
    maker_order_id: String,
    fill_qty: i64,
) -> Result<(), DbErr> {
    db.transaction::<_, (), DbErr>(|txn| {
        Box::pin(async move {
            // 1. Insert fill
            fill_data.insert(txn).await?;

            // 2. Update Taker Order
            orders::Entity::update_many()
                .filter(orders::Column::Id.eq(&taker_order_id))
                .col_expr(orders::Column::FilledQty, Expr::col(orders::Column::FilledQty).add(fill_qty))
                .exec(txn)
                .await?;

            // 3. Update Maker Order
            orders::Entity::update_many()
                .filter(orders::Column::Id.eq(&maker_order_id))
                .col_expr(orders::Column::FilledQty, Expr::col(orders::Column::FilledQty).add(fill_qty))
                .exec(txn)
                .await?;

            Ok(()) // Commits automatically on Ok, rolls back automatically on Err!
        })
    })
    .await
}
```

---

### 7. The Golden Rules to Never Get Stuck with SeaORM

1. **Always use `.into()` to mutate**: If you queried a `Model` and want to modify it, do `let mut active: ActiveModel = model.into(); active.field = Set(...); active.update(db).await?;`.
2. **Handle `r#type` cleanly**: `type` is a reserved keyword in Rust. In your entity, write `pub r#type: OrderType;`. In queries, access it with `Column::Type`.
3. **Use `DbErr` for Error Handling**: All SeaORM methods return `Result<T, DbErr>`. In handlers, map it with `.map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))`.
4. **Use Transactions for Multi-table Writes**: Any fill or liquidation write must use `db.transaction()` so a crash midway never corrupts your financial records.

---

## 🏛️ Dual-Database Architecture: Relational Postgres + TimescaleDB

To guarantee peak performance and clean data lifecycle boundaries, the system physically separates high-value transactional data from high-volume time-series market data:

1. **Relational Postgres (`perp_db` on Port 5432)**:
   - Holds: `users`, `orders`, `fills`, `transactions`.
   - Characteristics: Low write volume, high financial integrity requirement, kept indefinitely for accounting and compliance.
2. **TimescaleDB (`perp_timescale` on Port 5433)**:
   - Holds: `candles` (OHLCV) and optionally `trade_ticks`.
   - Characteristics: Massive write volume (gigabytes/day), independent retention policies, easily tiered or archived to AWS S3 Glacier without touching user balances.

---

### 1. Multi-Database Docker Setup (`docker-compose.yml`)

Run this in your repo root to spin up Postgres, TimescaleDB, and Redis:

```yaml
version: '3.8'

services:
  # 1. Core Financial Relational DB (Port 5432)
  postgres:
    image: postgres:16-alpine
    container_name: perp-postgres
    ports:
      - "5432:5432"
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: password
      POSTGRES_DB: perp_db
    volumes:
      - pg_data:/var/lib/postgresql/data
    restart: always

  # 2. Time-Series OHLCV Candlestick DB (Port 5433)
  timescaledb:
    image: timescale/timescaledb:latest-pg16
    container_name: perp-timescale
    ports:
      - "5433:5432" # Host port 5433 maps to container port 5432
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: password
      POSTGRES_DB: perp_timescale
    volumes:
      - timescale_data:/var/lib/postgresql/data
    restart: always

  # 3. Redis Message Broker (Port 6379)
  redis:
    image: redis:7-alpine
    container_name: perp-redis
    ports:
      - "6379:6379"
    restart: always

volumes:
  pg_data:
  timescale_data:
```

---

### 2. Environment Configuration (`.env`)

```env
# Relational DB (Users, Orders, Fills, Transactions)
DATABASE_URL=postgres://postgres:password@localhost:5432/perp_db

# TimescaleDB (Candlesticks / Market Analytics)
TIMESCALE_URL=postgres://postgres:password@localhost:5433/perp_timescale

# Redis
REDIS_URL=redis://127.0.0.1:6379
```

---

### 3. TimescaleDB Schema & Hypertables (`perp_timescale`)

Run this migration on the TimescaleDB instance (Port 5433):

```sql
-- Connect to: postgres://postgres:password@localhost:5433/perp_timescale

CREATE TABLE IF NOT EXISTS candles (
    time TIMESTAMPTZ NOT NULL,
    market VARCHAR(32) NOT NULL,
    interval VARCHAR(16) NOT NULL, -- '1s', '1m', '5m', '15m', '1h', '1d'
    open BIGINT NOT NULL,
    high BIGINT NOT NULL,
    low BIGINT NOT NULL,
    close BIGINT NOT NULL,
    volume BIGINT NOT NULL,
    PRIMARY KEY (time, market, interval)
);

-- Turn into Timescale Hypertable partitioned by time:
SELECT create_hypertable('candles', 'time', if_not_exists => TRUE);

-- Index for TradingView / Frontend chart queries:
CREATE INDEX IF NOT EXISTS idx_candles_market_interval
ON candles (market, interval, time DESC);

-- (Optional) Built-in Compression & Glacier Retention Policies:
-- ALTER TABLE candles SET (timescaledb.compress);
-- SELECT add_compression_policy('candles', INTERVAL '7 days');
-- SELECT add_retention_policy('candles', INTERVAL '90 days');
```

---

### 4. Dual Connection Pool in `libs/db`

In `libs/db/src/connection.rs`, manage both database connections in one unified struct:

```rust
use sea_orm::{ConnectOptions, Database, DatabaseConnection, DbErr};
use std::time::Duration;

#[derive(Clone)]
pub struct DbPools {
    pub app_db: DatabaseConnection,        // Port 5432: users, orders, fills, transactions
    pub timescale_db: DatabaseConnection,  // Port 5433: candles
}

impl DbPools {
    pub async fn init() -> Result<Self, DbErr> {
        let app_url = std::env::var("DATABASE_URL")
            .expect("DATABASE_URL must be set");
        let timescale_url = std::env::var("TIMESCALE_URL")
            .expect("TIMESCALE_URL must be set");

        let mut app_opt = ConnectOptions::new(app_url);
        app_opt.max_connections(20)
               .min_connections(5)
               .connect_timeout(Duration::from_secs(8));

        let mut ts_opt = ConnectOptions::new(timescale_url);
        ts_opt.max_connections(20)
              .min_connections(5)
              .connect_timeout(Duration::from_secs(8));

        let app_db = Database::connect(app_opt).await?;
        let timescale_db = Database::connect(ts_opt).await?;

        Ok(Self {
            app_db,
            timescale_db,
        })
    }
}
```

---

### 5. Candlestick Entity & Service Methods (`libs/db`)

#### A. Entity Model (`libs/db/src/entities/candles.rs`)
```rust
use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, Serialize, Deserialize)]
#[sea_orm(table_name = "candles")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub time: DateTimeWithTimeZone,
    #[sea_orm(primary_key)]
    pub market: String,
    #[sea_orm(primary_key)]
    pub interval: String,
    pub open: i64,
    pub high: i64,
    pub low: i64,
    pub close: i64,
    pub volume: i64,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
```

#### B. Ingestion in `db-poller` (Write to TimescaleDB)
```rust
use sea_orm::*;
use crate::entities::candles;
use chrono::Utc;

pub async fn save_candle(
    timescale_db: &DatabaseConnection,
    market: &str,
    interval: &str,
    bucket_time: chrono::DateTime<Utc>,
    open: i64,
    high: i64,
    low: i64,
    close: i64,
    volume: i64,
) -> Result<(), DbErr> {
    let candle = candles::ActiveModel {
        time: Set(bucket_time.into()),
        market: Set(market.to_string()),
        interval: Set(interval.to_string()),
        open: Set(open),
        high: Set(high),
        low: Set(low),
        close: Set(close),
        volume: Set(volume),
    };

    candles::Entity::insert(candle)
        .on_conflict(
            sea_orm::sea_query::OnConflict::columns([
                candles::Column::Time,
                candles::Column::Market,
                candles::Column::Interval,
            ])
            .update_columns([
                candles::Column::High,
                candles::Column::Low,
                candles::Column::Close,
                candles::Column::Volume,
            ])
            .to_owned(),
        )
        .exec(timescale_db)
        .await?;

    Ok(())
}
```

#### C. Chart Queries in `api-server` (Read from TimescaleDB)
```rust
use sea_orm::*;
use crate::entities::candles;
use chrono::{DateTime, Utc};

pub async fn get_candles_for_chart(
    timescale_db: &DatabaseConnection,
    market: &str,
    interval: &str,
    from_time: DateTime<Utc>,
    to_time: DateTime<Utc>,
    limit: u64,
) -> Result<Vec<candles::Model>, DbErr> {
    candles::Entity::find()
        .filter(candles::Column::Market.eq(market))
        .filter(candles::Column::Interval.eq(interval))
        .filter(candles::Column::Time.gte(from_time))
        .filter(candles::Column::Time.lte(to_time))
        .order_by_asc(candles::Column::Time) // Ascending order required by TradingView / chart UI
        .limit(limit)
        .all(timescale_db)
        .await
}
```

---

### 6. Service Ingestion Routing Summary

```
                  ┌───────────────────────┐
                  │    Matching Engine    │
                  └───────────┬───────────┘
                              │
                    XADD engine:events
                              │
                              ▼
                  ┌───────────────────────┐
                  │       DB Poller       │
                  └──────┬─────────┬──────┘
                         │         │
    Order, Fill, Ledger  │         │  Candle, Tick
    events (low volume)  │         │  events (high volume)
                         ▼         ▼
             ┌──────────────┐   ┌──────────────┐
             │ Postgres:16  │   │ TimescaleDB  │
             │  (Port 5432) │   │  (Port 5433) │
             │  - users     │   │  - candles   │
             │  - orders    │   │  - ticks     │
             │  - fills     │   │              │
             │  - txs       │   │              │
             └──────────────┘   └──────────────┘
                    ▲                  ▲
                    │                  │
           Account, Auth, Orders   Chart Queries
                    │                  │
             ┌──────┴──────────────────┴──────┐
             │           API Server           │
             └────────────────────────────────┘
```


────────────────────────────────────────────────────────────────────────────────

 ### How to do "DB Push" in SeaORM (Pure Rust, 0 SQL)

 SeaORM provides sea_orm::Schema, which inspects your Entity structs and derives the CREATE TABLE IF NOT
 EXISTS and CREATE TYPE ... AS ENUM statements automatically.

 Here is how to set up a cargo run --bin db-push command in your project.

 ────────────────────────────────────────────────────────────────────────────────

 #### Step 1: Write the Sync Function (libs/db/src/sync.rs)

 This function takes your SeaORM entities and enums, converts them to DDL statements, and executes them
 against the database.

 ```rust
   use sea_orm::{
       sea_query::extension::postgres::Type,
       ConnectionTrait, DatabaseConnection, DbErr, Schema
   };

   // Import all your entities & enums
   use crate::entities::{
       enums::{OrderSide, OrderStatus, OrderType, TransactionType},
       users,
       orders,
       fills,
       transactions,
   };

   pub async fn push_schema(db: &DatabaseConnection) -> Result<(), DbErr> {
       let backend = db.get_database_backend();
       let schema = Schema::new(backend);

       // 1. Create Postgres ENUMs first (if using Postgres and if not exists)
       // Note: In Postgres, custom enums must exist before tables reference them.
       let enums = [
           schema.create_enum_from_entity::<OrderSide>(),
           schema.create_enum_from_entity::<OrderType>(),
           schema.create_enum_from_entity::<OrderStatus>(),
           schema.create_enum_from_entity::<TransactionType>(),
       ];

       for mut stmt in enums {
           // execute enum creation; ignore error if type already exists
           let _ = db.execute(backend.build(&stmt)).await;
       }

       // 2. Create Tables directly from Entities (users first for FK dependencies)
       let tables = [
           schema.create_table_from_entity(users::Entity).if_not_exists(),
           schema.create_table_from_entity(orders::Entity).if_not_exists(),
           schema.create_table_from_entity(fills::Entity).if_not_exists(),
           schema.create_table_from_entity(transactions::Entity).if_not_exists(),
       ];

       for stmt in tables {
           db.execute(backend.build(&stmt)).await?;
       }

       println!("✅ Database schema synchronized successfully!");
       Ok(())
   }
 ```

 ────────────────────────────────────────────────────────────────────────────────

 #### Step 2: Add a Runnable Binary for db-push

 In your libs/db/Cargo.toml (or Cargo.toml root), define a small binary:

 ```toml
   [[bin]]
   name = "db-push"
   path = "src/bin/push.rs"
 ```

 Create libs/db/src/bin/push.rs:

 ```rust
   use db::connection::establish_connection;
   use db::sync::push_schema;

   #[tokio::main]
   async fn main() -> Result<(), Box<dyn std::error::Error>> {
       dotenvy::dotenv().ok();

       println!("Connecting to database...");
       let db = establish_connection().await?;

       println!("Pushing Rust Entity schemas to database...");
       push_schema(&db).await?;

       Ok(())
   }
 ```

 Now whenever you change or create structs in Rust, you just run:

 ```bash
   cargo run --bin db-push
 ```

 Your database tables and enums are created automatically.

 ────────────────────────────────────────────────────────────────────────────────

 ### What about TimescaleDB (candles)?

 For TimescaleDB, SeaORM will create the table candles, but you will still need one extra call to turn it
 into a hypertable:

 ```rust
   pub async fn push_timescale_schema(timescale_db: &DatabaseConnection) -> Result<(), DbErr> {
       let backend = timescale_db.get_database_backend();
       let schema = Schema::new(backend);

       // 1. Create the candles table from entity
       let stmt = schema.create_table_from_entity(crate::entities::candles::Entity).if_not_exists();
       timescale_db.execute(backend.build(&stmt)).await?;

       // 2. Register hypertable (Timescale specific)
       let _ = timescale_db.execute_unprepared(
           "SELECT create_hypertable('candles', 'time', if_not_exists => TRUE);"
       ).await;

       println!("✅ Timescale hypertable created!");
       Ok(())
   }
 ```

 ────────────────────────────────────────────────────────────────────────────────

 ### Comparison: Prisma vs SeaORM

 ┌───────────────────────┬──────────────────────┬──────────────────────────────────────────────────────────┐
 │ Behavior              │ Prisma               │ SeaORM Equivalent                                        │
 ├───────────────────────┼──────────────────────┼──────────────────────────────────────────────────────────┤
 │ Write Model First     │ Write in             │ Write Rust struct with DeriveEntityModel                 │
 │                       │ schema.prisma        │                                                          │
 ├───────────────────────┼──────────────────────┼──────────────────────────────────────────────────────────┤
 │ Push without          │ bunx prisma db push  │ schema.create_table_from_entity(Entity).if_not_exists()  │
 │ Migrations            │                      │                                                          │
 ├───────────────────────┼──────────────────────┼──────────────────────────────────────────────────────────┤
 │ Production Migrations │ prisma migrate dev   │ sea-orm-migration (when you want versioned SQL           │
 │                       │                      │ migrations later)                                        │
 └───────────────────────┴──────────────────────┴──────────────────────────────────────────────────────────┘

 ### Summary

 You don't need to write manual SQL scripts. Define your Rust structs (#[derive(DeriveEntityModel)]), use
 schema.create_table_from_entity(), and you get the exact db push workflow in Rust.
