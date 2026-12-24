# Perpetual exchange backend

The Axum API appends commands to Redis. The dispatcher forwards them to a single
settlement task, which owns the balances, positions, and event sequence. A worker
per market selects eligible resting orders in price-time order. Settlement then
applies fills and passes the state and events to the acknowledgment task.

Redis commits the engine state, stream cursor, and events together. The API
awaits a correlated reply on `engine:acks` for up to 10 seconds. Under a timeout,
the command can still complete. Supply an `Idempotency-Key` header on mutations
and reuse that key with the same body when retrying. Reusing a key with a
different command returns an error.

The DB poller projects `engine:events` into Postgres and candle aggregates into
TimescaleDB. It acknowledges Redis after the writes succeed. HTTP history can
lag behind an engine reply. Trade messages are available over WebSocket on
`trades.<market>`.

## Run locally

Start Redis, Postgres, and TimescaleDB with `docker compose up -d`. Use fresh
databases for this schema or migrate data from the old SQLx schema before
startup. The services synchronize the current SeaORM schema at startup.

Set a random `JWT_SECRET` of at least 32 bytes for the API. See
[the API environment example](api-server/.env.example) for connection defaults.
To exercise demo deposits and withdrawals, set
`ENABLE_SIMULATED_TRANSFERS=true` for the API on a local development instance.

Run each service in its own terminal from the workspace root.

```sh
cargo run -p matching-engine
cargo run -p db-poller
cargo run -p perp-rust
cargo run -p ws-server
cargo run -p price-feed
```

`REDIS_URL` configures all services. Keep Redis private because its command
stream also accepts internal market and funding commands. `MARKETS` configures
the price feed and WebSocket relay. The default markets are BTCUSDT, SOLUSDC,
and ETHUSDT. The price feed subscribes to the Binance USDⓈ-M market endpoint.
[Binance WebSocket documentation](https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Connect)

## Demo market maker

The demo service registers BTCUSDT, ETHUSDT, SOLUSDC, BNBUSDT, XRPUSDT, and ADAUSDT.
It refreshes two-sided liquidity and attempts a one-contract simulated trade per market every eight
seconds. Trades between the demo accounts only execute when the maker’s quote is first in the book.
Both accounts use test balances, and existing user orders retain price-time priority. The service
withdraws its quotes when an observed mark is stale or it receives a graceful shutdown signal.

Run this service only on a demo instance. Set `ENABLE_SIMULATED_TRANSFERS=true` on the API,
matching engine, and market maker. Configure `MARKETS=BTCUSDT,ETHUSDT,SOLUSDC,BNBUSDT,XRPUSDT,ADAUSDT`
on the price feed and WebSocket relay. Create and fund two dedicated demo accounts using the
existing signup and simulated onramp endpoints. Set `DEMO_MAKER_USER_ID` and `DEMO_TAKER_USER_ID`
to those distinct numeric user IDs and point `REDIS_URL` at the same Redis as the engine.

```sh
cargo run --release -p matching-engine --bin demo-market-maker
```

`GET /markets` reads the registered catalog from the engine. Prices use integer cents, and
`mark_price` is null when the mark is unavailable or stale. The top-level `simulated` field
identifies the demo instance.

## Nova clients

The [Next.js website and terminal](apps/frontend) and [Expo mobile app](apps/mobile)
use the public Perps REST and WebSocket endpoints by default.

Run the website with:

```sh
cd apps/frontend
npm ci
npm run dev
```

Run the mobile app with:

```sh
cd apps/mobile
npm ci
npx expo start --go --lan
```

Set the Vercel root directory to `apps/frontend`. For local backend development,
set `API_INTERNAL_URL` and `NEXT_PUBLIC_WS_BASE_URL` for the website, or
`EXPO_PUBLIC_API_BASE_URL` and `EXPO_PUBLIC_WS_BASE_URL` for Expo. Use addresses
reachable from the phone when testing on a physical device.

## API

The route definitions are in [api-server/src/app.rs](api-server/src/app.rs),
request and engine response types in
[libs/shared-types/src/exchange.rs](libs/shared-types/src/exchange.rs), and
WebSocket payloads in [ws-server/src/types.rs](ws-server/src/types.rs).

### Connection settings

Local API: `http://127.0.0.1:3000` (override with `API_ADDR`).
Local WebSocket: `ws://127.0.0.1:3001/ws` (override with `PORT` or `WS_ADDR`).

The workstation demo uses these stable Cloudflare Tunnel endpoints:

```env
API_URL=https://perps-api.0xlocked.in
WS_URL=wss://perps-ws.0xlocked.in/ws
```

The named tunnel `perp-workstation` forwards both hostnames to the private
workstation gateway. Hostnames remain fixed across tunnel reconnects. The
workstation must remain awake and online. Its gateway supplies CORS headers;
the Rust API itself does not configure CORS. Production browser deployments
should allow their frontend origins at the gateway. Database and Redis ports
remain private. Simulated transfers are enabled on this demo: any registered
account can add demo balance with `POST /balance/onramp` and withdraw it with
`POST /balance/offramp`. These balances are simulated, not real deposits.

### Authentication and conventions

Send JSON bodies with `Content-Type: application/json`. `POST /signup` accepts
`{"username":"alice","name":"Alice","password":"replace-with-a-strong-password"}`;
`POST /login` accepts `{"username":"alice","password":"replace-with-a-strong-password"}`.
Both return `{"data": <user object>, "token": "<JWT>"}` with HTTP 200.
The JWT expires after 24 hours. There is no refresh-token or logout endpoint;
log in again when needed. For every protected endpoint, send:

```http
Authorization: Bearer <JWT>
```

Signup requires a nonblank username (up to 64 bytes), nonblank name (up to
128 bytes), and password of 8–128 bytes. Duplicate usernames return 409.
Amounts and prices are integer quote cents (e.g. `10000` means 100.00 quote
units); quantities are whole contracts. `max_slippage` is in basis points
(`100` = 1%). Default configured markets are `BTCUSDT`, `ETHUSDT`, `SOLUSDC`.
Use these exact, case-sensitive market identifiers.

### Public HTTP endpoints

| Method | Path | Body / response |
| --- | --- | --- |
| GET | `/` | Plain text `perp-rust` |
| GET | `/health` | HTTP 200 with empty body; process health, not a full dependency readiness check |
| POST | `/signup` | Signup body above; user object and token |
| POST | `/login` | Login body above; user object and token |
| GET | `/markets` | `{markets: [{symbol, mark_price, max_leverage}], simulated}` |
| GET | `/markets/{market}/depth` | `{symbol, bids: [{price, quantity}], asks: [{price, quantity}], timestamps}` |
| GET | `/markets/{market}/candles/{interval}` | Latest 500 candle rows, newest first; intervals: `1s`, `1m`, `5m`, `15m`, `1h`, `4h`, `1d` |

### Protected HTTP endpoints

Every route in this table requires a bearer token. Braces denote path
parameters, not literal URL characters. Reads are scoped to the token's user.

| Method | Path | Body / response |
| --- | --- | --- |
| GET | `/balance/equity` | Engine balance `{available, locked}` |
| GET | `/equity/available` | Alias of `/balance/equity`, same response |
| GET | `/balance/transactions` | Latest 200 ledger rows, newest first |
| POST | `/balance/onramp` | `{"amount":10000}`; simulated deposit, requires `ENABLE_SIMULATED_TRANSFERS=true` |
| POST | `/onramp` | Alias of `/balance/onramp` |
| POST | `/balance/offramp` | `{"amount":10000}`; simulated withdrawal, same feature flag |
| POST | `/orders` | Order body below; returns engine order object |
| POST | `/order` | Alias of `POST /orders` |
| DELETE | `/orders/{id}` | Cancel the order identified by `{id}`; no body |
| DELETE | `/order` | Cancel with `{"order_id":"<order-id>"}` |
| GET | `/orders/{market}` | Latest 200 order rows for that market, newest first |
| GET | `/orders/open/{market}` | Latest 200 open or partially filled order rows for that market |
| GET | `/fills` | Latest 200 fills involving the user as maker or taker, newest first |
| GET | `/positions/open/{market}` | Current engine position view, or JSON `null` when absent |
| GET | `/positions/closed/{market}` | Latest 200 closed-position history rows, newest first |
| POST | `/positions/{market}/close` | `{"max_slippage":100}`; `{}` defaults slippage to 0 |
| POST | `/triggers` | Trigger body below; returns engine trigger object |
| GET | `/triggers/{market}` | Current engine trigger array for that market |
| DELETE | `/triggers/{id}` | Cancel trigger by its ID; no body |

Implementation detail relevant to clients: the router names the shared
`/orders/{...}` segment `id`, but **GET treats it as a market**, while DELETE
treats it as an order ID. Similarly, GET `/triggers/{...}` takes a market and
DELETE takes a trigger ID. There is no GET endpoint for a single order ID.
History reads come from DB projections and can lag successful engine replies.
History limits are fixed; there are no pagination query parameters.

### Order requests

```json
{
  "market": "BTCUSDT",
  "side": "LONG",
  "order_type": "LIMIT",
  "price": 5000000,
  "qty": 1,
  "leverage": 1,
  "max_slippage": 100,
  "post_only": true,
  "reduce_only": false
}
```

Required fields: `market`, `side` (`LONG` or `SHORT`), `order_type` (`LIMIT` or
`MARKET`), and `qty`. Defaults: `price=0`, `leverage=1`, `max_slippage=0`,
`post_only=false`, `reduce_only=false`. A limit order needs a valid positive
price. `market_id` is accepted as an alias for `market`, and `type` for
`order_type`; prefer the canonical field names above.
The order response contains `id`, `user_id`, `input` (the order request),
`filled_qty`, `status`, `reserved`, and `created_at`. Engine order statuses are
`Open`, `PartiallyFilled`, `Filled`, `Cancelled`. Projected history rows have
the database model's flat shape rather than the engine's nested `input` shape.

Market orders and position closes require a fresh mark and cancel any unfilled
remainder. A post-only order is rejected if it would immediately take liquidity.
A reduce-only order cannot increase the position. Rejections return HTTP 422
with an error message. The open-position view contains `user_id`, `market`,
`qty`, `entry_price`, `entry_notional`, `margin`, `mark_price`, and
`unrealized_pnl`; unavailable mark/PnL values can be `null`.

### Stop-loss and take-profit requests

```json
{
  "market": "BTCUSDT",
  "trigger_type": "STOP_LOSS",
  "trigger_price": 4900000,
  "qty": 1,
  "position_side": "LONG",
  "max_slippage": 1000
}
```

Required fields: `market`, `trigger_type` (`STOP_LOSS` or `TAKE_PROFIT`),
`trigger_price`, `qty`, and `position_side` (`LONG` or `SHORT`).
`max_slippage` defaults to 1000 basis points. The trigger object contains
`id`, `user_id`, and `input` (the trigger request).

### Retries and errors

For mutations, supply an `Idempotency-Key` and reuse the same key and body when
retrying an interrupted request. Keys must be 1–96 ASCII characters using
letters, digits, `-`, `_`, or `.`. Reusing a key for a different command is
rejected. The API waits up to 10 seconds for an engine acknowledgment; a 504
does not prove the command failed, because it may still complete.

Handler errors use `{"error":"<message>"}`. Malformed JSON or extraction
errors may use Axum's default response format. Common status codes:

| Status | Meaning |
| --- | --- |
| 400 | Invalid request, candle interval, or idempotency key |
| 401 | Missing, invalid, or expired bearer token; invalid login credentials |
| 403 | Simulated transfers are disabled |
| 409 | Username already exists |
| 422 | Engine rejected the command; JSON extraction can also return 422 |
| 500 | Internal database/application error |
| 503 | Engine reply or Redis command connection unavailable |
| 504 | Engine acknowledgment timed out |

### WebSocket market streams

Connect to the configured WebSocket URL ending in `/ws`. Market streams are
public and do not require a bearer token. Subscribe with:

```json
{"method":"SUBSCRIBE","params":["depth.BTCUSDT","trades.BTCUSDT","derivativeticker.BTCUSDT"]}
```

Unsubscribe using `{"method":"UNSUBSCRIBE","params":["depth.BTCUSDT"]}`.
One socket can subscribe to multiple channels and markets. The relay listens
for `depth.<market>`, `trades.<market>`, `ticker.<market>`, and
`derivativeticker.<market>`; a channel only emits when its producer publishes.
Messages are externally tagged JSON, for example:

```json
{"Depth":{"symbol":"BTCUSDT","bids":[{"price":5000000,"quantity":1}],"asks":[],"timestamps":1700000000000}}
```

Other envelopes are `{"Trade":{...}}`, `{"Ticker":{...}}`, and
`{"DerivativesTicker":{...}}`; their field definitions are in
[ws-server/src/types.rs](ws-server/src/types.rs). Subscription messages have
no acknowledgment response. Invalid client JSON closes the connection; slow
subscribers can be disconnected when their outbound queue fills. Clients must
reconnect and resubscribe after disconnection.

### Trading model notes

Liquidation cancels the user's resting orders in the market and attempts a
reduce-only close against available liquidity. The maintenance threshold is
50 basis points of notional. A trusted operator can submit `ApplyFunding` to
the private Redis command stream with `market`, a strictly increasing `period`,
a signed `rate_ppm`, and a unique `request_id`. This is not a public HTTP route.
The demo has no automated funding scheduler, insurance fund, or ADL policy.

## Integration tests

```sh
cargo build --workspace
python3 tests/backend_integration.py
```

The runner uses private loopback ports with temporary Redis and PostgreSQL
instances and a mock upstream WebSocket. It requires `redis-server`,
`redis-cli`, and PostgreSQL binaries (detected through `pg_config`, or set
`PG_BINDIR`). Use `TEST_TIMESCALE=1` on a PostgreSQL installation with
TimescaleDB to exercise hypertables. The default uses a separate PostgreSQL
candle database and tests the same projection and query operations.

Pass `TEST_TIMESCALE_URL` with a connection string to a disposable TimescaleDB
server. The integration runner creates and drops a uniquely named test database
on that server. `TEST_LIVE_BINANCE=1` additionally requires public Binance
WebSocket access and verifies fresh marks for all three markets in an isolated
Redis database.

For the order load test, build with `cargo build --release --workspace`, then
set `TEST_BIN_PROFILE=release RUN_BACKEND_LOAD=1`. The runner reports HTTP and
direct Redis reply latency and waits for order, fill, and candle projections
after each phase. Configure `LOAD_LEVELS` (requests in flight per market),
`LOAD_SECONDS` (ramp duration per level), and `LOAD_SUSTAIN` (an optional HTTP
level and duration pair, e.g. `4,20`). Set `TEST_STORAGE_ROOT` to a directory on
disk for a disk-backed Redis AOF and PostgreSQL run. The default uses the
system temporary directory. Redis uses `appendfsync always` by default.
