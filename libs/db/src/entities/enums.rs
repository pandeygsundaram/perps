use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, EnumIter, DeriveActiveEnum, Serialize, Deserialize)]
#[sea_orm(rs_type = "String", db_type = "Enum", enum_name = "order_side")]
pub enum OrderSide{
    #[sea_orm(string_value = "LONG")]
    Long, 
    #[sea_orm(string_value = "SHORT")]
    Short
}


#[derive(Debug, Clone, PartialEq, Eq, EnumIter, DeriveActiveEnum, Serialize, Deserialize)]
#[sea_orm(rs_type = "String", db_type = "Enum", enum_name = "order_type")]
pub enum OrderType {
    #[sea_orm(string_value = "LIMIT")]
    Limit,
    #[sea_orm(string_value = "MARKET")]
    Market,
}

#[derive(Debug, Clone, PartialEq, Eq, EnumIter, DeriveActiveEnum, Serialize, Deserialize)]
#[sea_orm(rs_type = "String", db_type = "Enum", enum_name = "order_status")]
pub enum OrderStatus {
    #[sea_orm(string_value = "OPEN")]
    Open,
    #[sea_orm(string_value = "PARTIALLY_FILLED")]
    PartiallyFilled,
    #[sea_orm(string_value = "FILLED")]
    Filled,
    #[sea_orm(string_value = "CANCELLED")]
    Cancelled,
    #[sea_orm(string_value = "REJECTED")]
    Rejected,
}

#[derive(Debug, Clone, PartialEq, Eq, EnumIter, DeriveActiveEnum, Serialize, Deserialize)]
#[sea_orm(rs_type = "String", db_type = "Enum", enum_name = "transaction_type")]
pub enum TransactionType {
    #[sea_orm(string_value = "ONRAMP")]
    Onramp,
    #[sea_orm(string_value = "OFFRAMP")]
    Offramp,
    #[sea_orm(string_value = "TRADE_FEE")]
    TradeFee,
    #[sea_orm(string_value = "REALIZED_PNL")]
    RealizedPnl,
    #[sea_orm(string_value = "FUNDING_PAYMENT")]
    FundingPayment,
    #[sea_orm(string_value = "FUNDING_DEDUCTION")]
    FundingDeduction,
    #[sea_orm(string_value = "LIQUIDATION")]
    Liquidation,
    #[sea_orm(string_value = "ADL")]
    Adl,
}