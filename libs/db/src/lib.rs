pub mod connection;
pub mod entities;
pub mod sync;

// Re-export common types so callers don't have to write long paths
pub use connection::DbPools;
pub use sea_orm::{DatabaseConnection, DbErr, SqlErr};
pub use sync::ensure_schema_synced;
pub mod repository;
