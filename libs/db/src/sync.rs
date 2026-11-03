use sea_orm::{ConnectionTrait, DbErr, Schema};
use crate::connection::DbPools;
use crate::entities::{
    candles,
    enums::{OrderSide, OrderStatus, OrderType, TransactionType},
    fills, orders, transactions, users,
};

pub async fn ensure_schema_synced(pools: &DbPools) -> Result<(), DbErr> {
    let app_backend = pools.app_db.get_database_backend();
    let app_schema = Schema::new(app_backend);

    // 1. Create Postgres ENUMs in Relational DB (Port 5432)
    let enums = [
        app_schema.create_enum_from_active_enum::<OrderSide>(),
        app_schema.create_enum_from_active_enum::<OrderType>(),
        app_schema.create_enum_from_active_enum::<OrderStatus>(),
        app_schema.create_enum_from_active_enum::<TransactionType>(),
    ];
    for stmt in &enums {
        // Ignore error if enum type already exists
        let _ = pools.app_db.execute(app_backend.build(stmt)).await;
    }

    // 2. Create Relational Tables (in dependency order)
    let tables = [
        app_schema.create_table_from_entity(users::Entity),
        app_schema.create_table_from_entity(orders::Entity),
        app_schema.create_table_from_entity(fills::Entity),
        app_schema.create_table_from_entity(transactions::Entity),
    ];
    for mut stmt in tables {
        stmt.if_not_exists();
        pools.app_db.execute(app_backend.build(&stmt)).await?;
    }

    // 3. Create Candles Table & Hypertable in TimescaleDB (Port 5433)
    let ts_backend = pools.timescale_db.get_database_backend();
    let ts_schema = Schema::new(ts_backend);
    let mut candle_table = ts_schema.create_table_from_entity(candles::Entity);
    candle_table.if_not_exists();
    pools.timescale_db.execute(ts_backend.build(&candle_table)).await?;

    let _ = pools.timescale_db.execute_unprepared(
        "SELECT create_hypertable('candles', 'time', if_not_exists => TRUE);"
    ).await;

    println!("All database schemas verified & synchronized!");
    Ok(())
}