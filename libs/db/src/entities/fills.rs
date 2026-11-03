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