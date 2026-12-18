use crate::{
    DbPools,
    entities::{candles, enums::*, fills, orders, transactions, users},
};
use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseConnection, DbBackend, DbErr,
    EntityTrait, QueryFilter, QueryOrder, QuerySelect, Set, Statement, TransactionTrait,
    sea_query::OnConflict,
};
use shared_types::exchange::{Event, EventData, LedgerKind, Order, Side, Status};
use std::collections::{BTreeMap, HashSet};

pub async fn create_user(
    db: &DatabaseConnection,
    username: String,
    name: String,
    password: String,
) -> Result<users::Model, DbErr> {
    users::ActiveModel {
        username: Set(username),
        name: Set(name),
        password: Set(password),
        created_at: Set(Utc::now().fixed_offset()),
        ..Default::default()
    }
    .insert(db)
    .await
}

pub async fn find_user(
    db: &DatabaseConnection,
    username: &str,
) -> Result<Option<users::Model>, DbErr> {
    users::Entity::find()
        .filter(users::Column::Username.eq(username))
        .one(db)
        .await
}

pub async fn user_orders(
    db: &DatabaseConnection,
    user: i32,
    market: Option<String>,
    open: bool,
) -> Result<Vec<orders::Model>, DbErr> {
    let mut query = orders::Entity::find().filter(orders::Column::UserId.eq(user));
    if let Some(market) = market {
        query = query.filter(orders::Column::Market.eq(market));
    }
    if open {
        query = query.filter(
            orders::Column::Status.is_in([OrderStatus::Open, OrderStatus::PartiallyFilled]),
        );
    }
    query
        .order_by_desc(orders::Column::UpdatedAt)
        .order_by_desc(orders::Column::Id)
        .limit(200)
        .all(db)
        .await
}

pub async fn user_fills(db: &DatabaseConnection, user: i32) -> Result<Vec<fills::Model>, DbErr> {
    use sea_orm::Condition;
    fills::Entity::find()
        .filter(
            Condition::any()
                .add(fills::Column::MakerId.eq(user))
                .add(fills::Column::TakerId.eq(user)),
        )
        .order_by_desc(fills::Column::CreatedAt)
        .order_by_desc(fills::Column::Id)
        .limit(200)
        .all(db)
        .await
}

pub async fn user_ledger(
    db: &DatabaseConnection,
    user: i32,
) -> Result<Vec<transactions::Model>, DbErr> {
    transactions::Entity::find()
        .filter(transactions::Column::UserId.eq(user))
        .order_by_desc(transactions::Column::CreatedAt)
        .order_by_desc(transactions::Column::Id)
        .limit(200)
        .all(db)
        .await
}

pub async fn market_candles(
    db: &DatabaseConnection,
    market: &str,
    interval: &str,
) -> Result<Vec<candles::Model>, DbErr> {
    candles::Entity::find()
        .filter(candles::Column::Market.eq(market))
        .filter(candles::Column::Interval.eq(interval))
        .order_by_desc(candles::Column::Time)
        .limit(500)
        .all(db)
        .await
}

fn timestamp(ms: i64) -> Result<DateTime<FixedOffset>, DbErr> {
    DateTime::from_timestamp_millis(ms)
        .map(|time| time.fixed_offset())
        .ok_or_else(|| DbErr::Custom("invalid event timestamp".into()))
}

fn side(value: Side) -> OrderSide {
    match value {
        Side::Long => OrderSide::Long,
        Side::Short => OrderSide::Short,
    }
}

fn order_model(order: &Order, now: DateTime<FixedOffset>) -> Result<orders::ActiveModel, DbErr> {
    Ok(orders::ActiveModel {
        id: Set(order.id.clone()),
        user_id: Set(order.user_id),
        market: Set(order.input.market.clone()),
        side: Set(side(order.input.side)),
        r#type: Set(match order.input.order_type {
            shared_types::exchange::OrderType::Limit => OrderType::Limit,
            shared_types::exchange::OrderType::Market => OrderType::Market,
        }),
        price: Set(order.input.price),
        qty: Set(order.input.qty),
        filled_qty: Set(order.filled_qty),
        status: Set(match order.status {
            Status::Open => OrderStatus::Open,
            Status::PartiallyFilled => OrderStatus::PartiallyFilled,
            Status::Filled => OrderStatus::Filled,
            Status::Cancelled => OrderStatus::Cancelled,
        }),
        reduce_only: Set(order.input.reduce_only),
        post_only: Set(order.input.post_only),
        created_at: Set(timestamp(order.created_at)?),
        updated_at: Set(now),
    })
}

pub(crate) async fn ensure_app_projection(db: &impl ConnectionTrait) -> Result<(), DbErr> {
    db.execute_unprepared("CREATE TABLE IF NOT EXISTS projected_events (id text PRIMARY KEY)")
        .await?;
    db.execute_unprepared(
        "CREATE TABLE IF NOT EXISTS position_history (
        event_id text PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id),
        market text NOT NULL, qty bigint NOT NULL, entry_price bigint NOT NULL,
        margin bigint NOT NULL, created_at timestamptz NOT NULL)",
    )
    .await?;
    db.execute_unprepared(
        "CREATE INDEX IF NOT EXISTS orders_user_market_history ON orders (user_id, market, updated_at DESC, id DESC);
         CREATE INDEX IF NOT EXISTS fills_maker_history ON fills (maker_id, created_at DESC, id DESC);
         CREATE INDEX IF NOT EXISTS fills_taker_history ON fills (taker_id, created_at DESC, id DESC);
         CREATE INDEX IF NOT EXISTS ledger_user_history ON transactions (user_id, created_at DESC, id DESC);
         CREATE INDEX IF NOT EXISTS position_user_closed_history ON position_history
             (user_id, market, created_at DESC, event_id DESC) WHERE qty = 0",
    ).await?;
    Ok(())
}

pub(crate) async fn ensure_timescale_projection(db: &impl ConnectionTrait) -> Result<(), DbErr> {
    db.execute_unprepared(
        "CREATE TABLE IF NOT EXISTS projected_trades (id text PRIMARY KEY);
         CREATE INDEX IF NOT EXISTS candles_market_interval_time ON candles (market, interval, time DESC)",
    ).await?;
    Ok(())
}

pub async fn closed_positions(
    db: &DatabaseConnection,
    user: i32,
    market: &str,
) -> Result<Vec<serde_json::Value>, DbErr> {
    let rows = db.query_all(Statement::from_sql_and_values(DbBackend::Postgres,
        "SELECT market, qty, entry_price, margin, created_at FROM position_history
         WHERE user_id = $1 AND market = $2 AND qty = 0 ORDER BY created_at DESC, event_id DESC LIMIT 200", [user.into(), market.into()])).await?;
    rows.into_iter()
        .map(|row| {
            Ok(serde_json::json!({
                "market": row.try_get::<String>("", "market")?,
                "qty": row.try_get::<i64>("", "qty")?,
                "entry_price": row.try_get::<i64>("", "entry_price")?,
                "margin": row.try_get::<i64>("", "margin")?,
                "created_at": row.try_get::<DateTime<FixedOffset>>("", "created_at")?,
            }))
        })
        .collect()
}

pub async fn project_events(pools: &DbPools, events: &[Event]) -> Result<(), DbErr> {
    let tx = pools.app_db.begin().await?;
    let ids = serde_json::json!(events.iter().map(|event| &event.id).collect::<Vec<_>>());
    let mut new_ids = tx
        .query_all(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "INSERT INTO projected_events (id) SELECT jsonb_array_elements_text($1::jsonb)
         ON CONFLICT DO NOTHING RETURNING id",
            [ids.into()],
        ))
        .await?
        .into_iter()
        .map(|row| row.try_get::<String>("", "id"))
        .collect::<Result<HashSet<_>, _>>()?;

    let mut order_updates = BTreeMap::new();
    let mut new_fills = Vec::new();
    let mut ledger = Vec::new();
    let mut positions = Vec::new();
    let mut candles = Vec::new();
    for event in events {
        let now = timestamp(event.timestamp)?;
        if let EventData::Fill(fill) = &event.data {
            // This database has an independent idempotency ledger. A retry can
            // still need to project candles after the relational commit succeeded.
            candles.push(
                serde_json::json!({ "id": event.id, "created_at": now, "market": fill.market,
                "price": fill.price, "qty": fill.qty, "sequence": event.sequence }),
            );
        }
        if !new_ids.remove(&event.id) {
            continue;
        }
        match &event.data {
            EventData::Order(order) => { order_updates.insert(&order.id, order_model(order, now)?); }
            EventData::Fill(fill) => new_fills.push(fills::ActiveModel {
                id: Set(event.id.clone()), market: Set(fill.market.clone()), maker_id: Set(fill.maker_id),
                taker_id: Set(fill.taker_id), maker_order_id: Set(fill.maker_order_id.clone()),
                taker_order_id: Set(fill.taker_order_id.clone()), side: Set(side(fill.side)),
                price: Set(fill.price), qty: Set(fill.qty), fee: Set(0), created_at: Set(now),
            }),
            EventData::Position(position) => positions.push(serde_json::json!({
                "event_id": event.id, "user_id": position.user_id, "market": position.market,
                "qty": position.qty, "entry_price": position.entry_price, "margin": position.margin, "created_at": now,
            })),
            EventData::Ledger { user_id, market, kind, amount, balance_after } => ledger.push(transactions::ActiveModel {
                id: Set(event.id.clone()), user_id: Set(*user_id), market: Set(market.clone()),
                r#type: Set(match kind {
                    LedgerKind::Onramp => TransactionType::Onramp,
                    LedgerKind::Offramp => TransactionType::Offramp,
                    LedgerKind::RealizedPnl => TransactionType::RealizedPnl,
                    LedgerKind::Liquidation => TransactionType::Liquidation,
                    LedgerKind::FundingPayment => TransactionType::FundingPayment,
                    LedgerKind::FundingDeduction => TransactionType::FundingDeduction,
                }),
                amount: Set(*amount), balance_after: Set(*balance_after), reference_id: Set(None), notes: Set(None),
                created_at: Set(now),
            }),
        }
    }
    if !order_updates.is_empty() {
        orders::Entity::insert_many(order_updates.into_values())
            .on_conflict(
                OnConflict::column(orders::Column::Id)
                    .update_columns([
                        orders::Column::FilledQty,
                        orders::Column::Status,
                        orders::Column::UpdatedAt,
                    ])
                    .to_owned(),
            )
            .exec_without_returning(&tx)
            .await?;
    }
    if !new_fills.is_empty() {
        fills::Entity::insert_many(new_fills)
            .exec_without_returning(&tx)
            .await?;
    }
    if !positions.is_empty() {
        tx.execute(Statement::from_sql_and_values(DbBackend::Postgres,
            "INSERT INTO position_history (event_id, user_id, market, qty, entry_price, margin, created_at)
             SELECT event_id, user_id, market, qty, entry_price, margin, created_at
             FROM jsonb_to_recordset($1::jsonb) AS position(event_id text, user_id int, market text,
                 qty bigint, entry_price bigint, margin bigint, created_at timestamptz)",
            [serde_json::Value::Array(positions).into()])).await?;
    }
    if !ledger.is_empty() {
        transactions::Entity::insert_many(ledger)
            .exec_without_returning(&tx)
            .await?;
    }
    tx.commit().await?;

    if !candles.is_empty() {
        pools.timescale_db.execute(Statement::from_sql_and_values(DbBackend::Postgres,
            "WITH trades AS (
                SELECT DISTINCT ON (id) * FROM jsonb_to_recordset($1::jsonb) AS trade(
                    id text, created_at timestamptz, market text, price bigint, qty bigint, sequence numeric)
                ORDER BY id, sequence
             ), accepted AS (
                INSERT INTO projected_trades (id) SELECT id FROM trades
                ON CONFLICT DO NOTHING RETURNING id
             ), buckets AS (
                SELECT date_bin(make_interval(secs => intervals.seconds), trade.created_at, '1970-01-01 UTC'::timestamptz) AS time,
                       trade.market, intervals.name AS interval, trade.price, trade.qty, trade.sequence
                FROM trades AS trade JOIN accepted USING (id)
                CROSS JOIN (VALUES ('1s', 1), ('1m', 60), ('5m', 300), ('15m', 900),
                                   ('1h', 3600), ('4h', 14400), ('1d', 86400)) AS intervals(name, seconds)
             )
             INSERT INTO candles (time, market, interval, open, high, low, close, volume)
             SELECT time, market, interval, (array_agg(price ORDER BY sequence))[1],
                    max(price), min(price), (array_agg(price ORDER BY sequence DESC))[1], sum(qty)::bigint
             FROM buckets GROUP BY time, market, interval
             ON CONFLICT (time, market, interval) DO UPDATE SET
                 high = greatest(candles.high, EXCLUDED.high), low = least(candles.low, EXCLUDED.low),
                 close = EXCLUDED.close, volume = candles.volume + EXCLUDED.volume",
            [serde_json::Value::Array(candles).into()])).await?;
    }
    Ok(())
}

/// Keep one projection reader active across deployments so candle close prices and
/// order revisions follow stream order. The detached session releases its lock
/// when dropped, including when the poller reconnects after an error.
pub async fn projection_lease(
    db: &DatabaseConnection,
) -> Result<sea_orm::sqlx::PgConnection, sea_orm::sqlx::Error> {
    let mut session = db.get_postgres_connection_pool().acquire().await?.detach();
    sea_orm::sqlx::query("SELECT pg_advisory_lock(1742717)")
        .execute(&mut session)
        .await?;
    Ok(session)
}
