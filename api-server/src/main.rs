mod app;
mod claims;
#[path = "utils/loopback.rs"]
mod loopback;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();
    let secret = std::env::var("JWT_SECRET")?;
    if secret.len() < 32 {
        return Err("JWT_SECRET must contain at least 32 bytes".into());
    }
    let address = std::env::var("API_ADDR").unwrap_or_else(|_| "0.0.0.0:3000".into());
    let redis = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1/".into());
    let db = db::DbPools::init().await?;
    db::ensure_schema_synced(&db).await?;
    let loopback = loopback::Loopback::connect(redis::Client::open(redis)?).await?;
    let listener = tokio::net::TcpListener::bind(&address).await?;
    eprintln!("api started address={}", listener.local_addr()?);
    let simulate_transfers = std::env::var("ENABLE_SIMULATED_TRANSFERS").as_deref() == Ok("true");
    axum::serve(
        listener,
        app::router(app::App {
            db,
            loopback,
            secret,
            simulate_transfers,
        }),
    )
    .await?;
    Ok(())
}
