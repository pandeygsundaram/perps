use sea_orm::{ConnectOptions, Database, DatabaseConnection, DbErr};
use std::time::Duration;

#[derive(Clone)]
pub struct DbPools {
    pub app_db: DatabaseConnection, // Port 5432: users, orders, fills, transactions
    pub timescale_db: DatabaseConnection, // Port 5433: candles
}

impl DbPools {
    pub async fn init() -> Result<Self, DbErr> {
        let app_url = std::env::var("DATABASE_URL")
            .unwrap_or_else(|_| "postgres://postgres:password@localhost:5432/perp_db".to_string());
        let timescale_url = std::env::var("TIMESCALE_URL").unwrap_or_else(|_| {
            "postgres://postgres:password@localhost:5433/perp_timescale".to_string()
        });

        let mut app_opt = ConnectOptions::new(app_url);
        app_opt
            .max_connections(20)
            .min_connections(5)
            .connect_timeout(Duration::from_secs(8));

        let mut ts_opt = ConnectOptions::new(timescale_url);
        ts_opt
            .max_connections(20)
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
