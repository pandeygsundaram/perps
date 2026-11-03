use db::{DbPools, ensure_schema_synced};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();

    println!("Connecting to Postgres and TimescaleDB...");
    let pools = DbPools::init().await?;

    println!("Checking and syncing schema...");
    ensure_schema_synced(&pools).await?;

    println!("Database is ready to rock!");
    Ok(())
}
