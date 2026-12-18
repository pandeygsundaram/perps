use crate::{
    connection::DbPools,
    entities::{
        candles,
        enums::{OrderSide, OrderStatus, OrderType, TransactionType},
        fills, orders, transactions, users,
    },
};
use sea_orm::{ConnectionTrait, DbErr, Schema, Statement, TransactionTrait};

pub async fn ensure_schema_synced(pools: &DbPools) -> Result<(), DbErr> {
    let app = pools.app_db.begin().await?;
    let app_backend = app.get_database_backend();
    app.execute_unprepared("SELECT pg_advisory_xact_lock(1742715)")
        .await?;
    let app_schema = Schema::new(app_backend);
    let enums = [
        app_schema.create_enum_from_active_enum::<OrderSide>(),
        app_schema.create_enum_from_active_enum::<OrderType>(),
        app_schema.create_enum_from_active_enum::<OrderStatus>(),
        app_schema.create_enum_from_active_enum::<TransactionType>(),
    ];
    for statement in enums {
        let definition = app_backend.build(&statement).sql;
        app.execute_unprepared(&format!(
            "DO $$ BEGIN {definition}; EXCEPTION WHEN duplicate_object THEN NULL; END $$"
        ))
        .await?;
    }

    for mut statement in [
        app_schema.create_table_from_entity(users::Entity),
        app_schema.create_table_from_entity(orders::Entity),
        app_schema.create_table_from_entity(fills::Entity),
        app_schema.create_table_from_entity(transactions::Entity),
    ] {
        app.execute(app_backend.build(statement.if_not_exists()))
            .await?;
    }
    let legacy = app
        .query_one(Statement::from_string(
            app_backend,
            "SELECT data_type FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'orders' AND column_name = 'id'",
        ))
        .await?;
    if legacy.is_some_and(|row| {
        row.try_get::<String>("", "data_type")
            .is_ok_and(|kind| kind == "integer")
    }) {
        return Err(DbErr::Custom("legacy sqlx orders schema detected; migrate it before starting services or use a fresh database".into()));
    }
    crate::repository::ensure_app_projection(&app).await?;
    app.commit().await?;

    let timescale = pools.timescale_db.begin().await?;
    let backend = timescale.get_database_backend();
    timescale
        .execute_unprepared("SELECT pg_advisory_xact_lock(1742716)")
        .await?;
    let mut statement = Schema::new(backend).create_table_from_entity(candles::Entity);
    timescale
        .execute(backend.build(statement.if_not_exists()))
        .await?;
    let installed = timescale
        .query_one(Statement::from_string(
            backend,
            "SELECT 1 FROM pg_extension WHERE extname = 'timescaledb'",
        ))
        .await?
        .is_some();
    if installed {
        timescale.execute_unprepared("SELECT create_hypertable('candles', 'time', if_not_exists => TRUE, migrate_data => TRUE)").await?;
    } else {
        eprintln!("db TimescaleDB extension unavailable; using a PostgreSQL candle table");
    }
    crate::repository::ensure_timescale_projection(&timescale).await?;
    timescale.commit().await?;
    Ok(())
}
