use argon2::{
    Argon2, PasswordHash, PasswordHasher, PasswordVerifier,
    password_hash::{SaltString, rand_core::OsRng},
};
use axum::{
    Extension, Json, Router,
    extract::{Path, Request, State},
    http::{HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use db::{DbPools, repository};
use serde::Deserialize;
use serde_json::{Value, json};
use shared_types::exchange::{Command, OrderInput, PositionView, TriggerInput};
use std::time::Instant;

use crate::{
    claims::{self, Claims},
    loopback::{self, Loopback},
};

#[derive(Clone)]
pub struct App {
    pub db: DbPools,
    pub loopback: Loopback,
    pub secret: String,
    pub simulate_transfers: bool,
}

type ApiResult = Result<Json<Value>, ApiError>;

struct ApiError(StatusCode, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

fn internal(error: impl std::fmt::Display) -> ApiError {
    eprintln!("api internal error={error}");
    ApiError(StatusCode::INTERNAL_SERVER_ERROR, "internal error".into())
}

fn invalid() -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, "invalid request".into())
}
fn unauthorized() -> ApiError {
    ApiError(StatusCode::UNAUTHORIZED, "invalid credentials".into())
}
fn response(value: impl serde::Serialize) -> ApiResult {
    Ok(Json(serde_json::to_value(value).map_err(internal)?))
}

pub fn router(app: App) -> Router {
    let protected = Router::new()
        .route("/balance/onramp", post(onramp))
        .route("/onramp", post(onramp))
        .route("/balance/offramp", post(offramp))
        .route("/balance/equity", get(balance))
        .route("/equity/available", get(balance))
        .route("/orders", post(place))
        .route("/order", post(place).delete(cancel_body))
        .route("/orders/{id}", delete(cancel).get(orders))
        .route("/orders/open/{market}", get(open_orders))
        .route("/fills", get(fills))
        .route("/balance/transactions", get(ledger))
        .route("/positions/open/{market}", get(open_position))
        .route("/positions/closed/{market}", get(closed_positions))
        .route("/positions/{market}/close", post(close))
        .route("/triggers", post(add_trigger))
        .route("/triggers/{id}", delete(cancel_trigger).get(triggers))
        .route_layer(middleware::from_fn_with_state(app.clone(), authenticate));
    Router::new()
        .route("/", get(|| async { "perp-rust" }))
        .route("/health", get(|| async { StatusCode::OK }))
        .route("/signup", post(signup))
        .route("/login", post(login))
        .route("/markets/{market}/candles/{interval}", get(candles))
        .route("/markets", get(markets))
        .route("/markets/{market}/depth", get(depth))
        .merge(protected)
        .layer(middleware::from_fn(log_request))
        .with_state(app)
}

async fn log_request(request: Request, next: Next) -> Response {
    let start = Instant::now();
    let method = request.method().clone();
    let path = request.uri().path().to_owned();
    let result = next.run(request).await;
    eprintln!(
        "api request method={method} path={path:?} status={} elapsed_ms={}",
        result.status().as_u16(),
        start.elapsed().as_millis()
    );
    result
}

async fn authenticate(
    State(app): State<App>,
    mut request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let token = request
        .headers()
        .get("authorization")
        .and_then(|header| header.to_str().ok())
        .and_then(|header| header.strip_prefix("Bearer "))
        .ok_or_else(unauthorized)?;
    let claims = claims::verify(token, &app.secret).map_err(|_| unauthorized())?;
    request.extensions_mut().insert(claims);
    Ok(next.run(request).await)
}

#[derive(Deserialize)]
struct Signup {
    username: String,
    name: String,
    password: String,
}

#[derive(Deserialize)]
struct Login {
    username: String,
    password: String,
}

async fn signup(State(app): State<App>, Json(input): Json<Signup>) -> ApiResult {
    if input.username.trim().is_empty()
        || input.username.len() > 64
        || input.name.trim().is_empty()
        || input.name.len() > 128
        || !(8..=128).contains(&input.password.len())
    {
        return Err(invalid());
    }
    let password = tokio::task::spawn_blocking(move || {
        Argon2::default()
            .hash_password(input.password.as_bytes(), &SaltString::generate(&mut OsRng))
            .map(|hash| hash.to_string())
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(internal)?
    .map_err(internal)?;
    let user = repository::create_user(&app.db.app_db, input.username, input.name, password)
        .await
        .map_err(|error| {
            if matches!(
                error.sql_err(),
                Some(db::SqlErr::UniqueConstraintViolation(_))
            ) {
                ApiError(StatusCode::CONFLICT, "username already exists".into())
            } else {
                internal(error)
            }
        })?;
    response(
        json!({ "data": user, "token": claims::issue(user.id, &app.secret).map_err(internal)? }),
    )
}

async fn login(State(app): State<App>, Json(input): Json<Login>) -> ApiResult {
    if input.username.len() > 64 || input.password.len() > 128 {
        return Err(unauthorized());
    }
    let user = repository::find_user(&app.db.app_db, &input.username)
        .await
        .map_err(internal)?
        .ok_or_else(unauthorized)?;
    let hash = user.password.clone();
    let valid = tokio::task::spawn_blocking(move || {
        PasswordHash::new(&hash).is_ok_and(|hash| {
            Argon2::default()
                .verify_password(input.password.as_bytes(), &hash)
                .is_ok()
        })
    })
    .await
    .map_err(internal)?;
    if !valid {
        return Err(unauthorized());
    }
    response(
        json!({ "data": user, "token": claims::issue(user.id, &app.secret).map_err(internal)? }),
    )
}

async fn command(app: App, user: Claims, headers: HeaderMap, command: Command) -> ApiResult {
    let id = headers
        .get("idempotency-key")
        .map(|value| {
            let value = value.to_str().map_err(|_| invalid())?;
            if value.is_empty()
                || value.len() > 96
                || !value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
            {
                return Err(invalid());
            }
            Ok(value.to_owned())
        })
        .transpose()?;
    engine_request(app, user.user_id, id, command).await
}

async fn engine_request(app: App, user_id: i32, id: Option<String>, command: Command) -> ApiResult {
    app.loopback
        .send(user_id, id, command)
        .await
        .map(Json)
        .map_err(|error| match error {
            loopback::Error::Rejected(reason) => ApiError(StatusCode::UNPROCESSABLE_ENTITY, reason),
            loopback::Error::Timeout => {
                ApiError(StatusCode::GATEWAY_TIMEOUT, "engine reply timed out".into())
            }
            loopback::Error::Disconnected => ApiError(
                StatusCode::SERVICE_UNAVAILABLE,
                "engine reply connection unavailable".into(),
            ),
            loopback::Error::Redis(error) => {
                eprintln!("api Redis command error={error}");
                ApiError(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "engine command connection unavailable".into(),
                )
            }
        })
}

#[derive(Deserialize)]
struct Amount {
    amount: i64,
}
async fn onramp(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    headers: HeaderMap,
    Json(input): Json<Amount>,
) -> ApiResult {
    if !app.simulate_transfers {
        return Err(ApiError(
            StatusCode::FORBIDDEN,
            "simulated transfers are disabled".into(),
        ));
    }
    command(
        app,
        user,
        headers,
        Command::AddBalance {
            amount: input.amount,
        },
    )
    .await
}
async fn offramp(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    headers: HeaderMap,
    Json(input): Json<Amount>,
) -> ApiResult {
    if !app.simulate_transfers {
        return Err(ApiError(
            StatusCode::FORBIDDEN,
            "simulated transfers are disabled".into(),
        ));
    }
    command(
        app,
        user,
        headers,
        Command::WithdrawBalance {
            amount: input.amount,
        },
    )
    .await
}
async fn balance(State(app): State<App>, Extension(user): Extension<Claims>) -> ApiResult {
    command(app, user, HeaderMap::new(), Command::GetBalance).await
}
async fn place(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    headers: HeaderMap,
    Json(input): Json<OrderInput>,
) -> ApiResult {
    command(app, user, headers, Command::CreateOrder(input)).await
}

#[derive(Deserialize)]
struct Cancel {
    order_id: String,
}
async fn cancel_body(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    headers: HeaderMap,
    Json(input): Json<Cancel>,
) -> ApiResult {
    command(
        app,
        user,
        headers,
        Command::CancelOrder {
            order_id: input.order_id,
        },
    )
    .await
}
async fn cancel(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    headers: HeaderMap,
    Path(order_id): Path<String>,
) -> ApiResult {
    command(app, user, headers, Command::CancelOrder { order_id }).await
}

#[derive(Deserialize)]
struct Close {
    #[serde(default)]
    max_slippage: i64,
}
async fn close(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    headers: HeaderMap,
    Path(market): Path<String>,
    Json(input): Json<Close>,
) -> ApiResult {
    command(
        app,
        user,
        headers,
        Command::ClosePosition {
            market,
            max_slippage: input.max_slippage,
        },
    )
    .await
}
async fn orders(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    Path(market): Path<String>,
) -> ApiResult {
    response(
        repository::user_orders(&app.db.app_db, user.user_id, Some(market), false)
            .await
            .map_err(internal)?,
    )
}
async fn open_orders(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    Path(market): Path<String>,
) -> ApiResult {
    response(
        repository::user_orders(&app.db.app_db, user.user_id, Some(market), true)
            .await
            .map_err(internal)?,
    )
}
async fn fills(State(app): State<App>, Extension(user): Extension<Claims>) -> ApiResult {
    response(
        repository::user_fills(&app.db.app_db, user.user_id)
            .await
            .map_err(internal)?,
    )
}
async fn open_position(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    Path(market): Path<String>,
) -> ApiResult {
    let Json(data) = command(app, user, HeaderMap::new(), Command::GetPositions).await?;
    let positions: Vec<PositionView> = serde_json::from_value(data).map_err(internal)?;
    response(
        positions
            .into_iter()
            .find(|view| view.position.market == market),
    )
}
async fn closed_positions(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    Path(market): Path<String>,
) -> ApiResult {
    response(
        repository::closed_positions(&app.db.app_db, user.user_id, &market)
            .await
            .map_err(internal)?,
    )
}
async fn candles(
    State(app): State<App>,
    Path((market, interval)): Path<(String, String)>,
) -> ApiResult {
    if !["1s", "1m", "5m", "15m", "1h", "4h", "1d"].contains(&interval.as_str()) {
        return Err(invalid());
    }
    response(
        repository::market_candles(&app.db.timescale_db, &market, &interval)
            .await
            .map_err(internal)?,
    )
}

async fn add_trigger(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    headers: HeaderMap,
    Json(input): Json<TriggerInput>,
) -> ApiResult {
    command(app, user, headers, Command::AddTrigger(input)).await
}

async fn cancel_trigger(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    headers: HeaderMap,
    Path(trigger_id): Path<String>,
) -> ApiResult {
    command(app, user, headers, Command::CancelTrigger { trigger_id }).await
}

async fn triggers(
    State(app): State<App>,
    Extension(user): Extension<Claims>,
    Path(market): Path<String>,
) -> ApiResult {
    command(app, user, HeaderMap::new(), Command::GetTriggers { market }).await
}

async fn ledger(State(app): State<App>, Extension(user): Extension<Claims>) -> ApiResult {
    response(
        repository::user_ledger(&app.db.app_db, user.user_id)
            .await
            .map_err(internal)?,
    )
}

async fn markets(State(app): State<App>) -> ApiResult {
    let simulated = app.simulate_transfers;
    let Json(markets) = engine_request(app, 0, None, Command::GetMarkets).await?;
    response(json!({"markets": markets, "simulated": simulated}))
}

async fn depth(State(app): State<App>, Path(market): Path<String>) -> ApiResult {
    engine_request(app, 0, None, Command::GetOrderbook { market }).await
}
