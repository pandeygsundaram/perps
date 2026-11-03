use serde::{Deserialize, Serialize};


pub struct EngineEvent{
    pub event_id : String,
    pub sequence : u64,
    pub timestamp: i64,
    pub event : EngineEventType
}

pub enum  EngineEventType {
    Order(OrderEvent),
    Fill(FillEvent),

    FundingPayment(FundingPaymentEvent),
    Onramp(OnrampEvent),
    Offramp(OfframpEvent),
    Liquidation(LiquidationEvent),
    Adl(AdlEvent),

    Candle(CandleEvent),
    Ticker(TickerEvent)
}


pub struct TickerEvent{
     pub market: String,

    pub timestamp: i64,

    pub price: String,
    pub volume: String,

    pub bid: String,
    pub ask: String,
}
pub struct CandleEvent{
    pub market: String,

    pub interval: CandleInterval,

    pub open_time: i64,
    pub close_time: i64,

    pub open: String,
    pub high: String,
    pub low: String,
    pub close: String,

    pub volume: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum CandleInterval {
    OneSecond,
    OneMinute,
    FiveMinutes,
    FifteenMinutes,
    OneHour,
    FourHours,
    OneDay,
}

pub struct AdlEvent{
    
 pub adl_id: String,

    pub user_id: String,
    pub market: String,

    pub side: PositionSide,

    pub quantity: String,
    pub price: String,

    pub realized_pnl: String,

    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum PositionSide {
    Long,
    Short,
}


#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum OrderStatus {
    Open,
    PartiallyFilled,
    Filled,
    Cancelled,
    Rejected,
}


pub struct LiquidationEvent{
     pub liquidation_id: String,

    pub user_id: String,
    pub market: String,

    pub side: PositionSide,

    pub quantity: String,
    pub price: String,

    pub realized_pnl: String,
    pub fee: String,

    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum OrderSide {
    Buy,
    Sell,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum OrderType {
    Market,
    Limit,
}

pub struct OrderEvent{
 pub order_id: String,
    pub user_id: String,

    pub market: String,
    pub side: OrderSide,
    pub order_type: OrderType,

    pub quantity: String,
    pub price: Option<String>,

    pub timestamp: i64,

}


pub struct FillEvent{
 pub fill_id: String,

    pub order_id: String,
    pub user_id: String,

    pub market: String,
    pub side: OrderSide,

    pub quantity: String,
    pub price: String,

    pub fee: String,
    pub fee_asset: String,

    pub timestamp: i64,
}

pub struct FundingPaymentEvent{
    pub funding_id: String,

    pub user_id: String,
    pub market: String,

    pub funding_rate: String,
    pub amount: String,
    pub asset: String,

    pub timestamp: i64,
}

pub struct OnrampEvent{
    pub onramp_id: String,
    pub user_id: String,

    pub fiat_asset: String,
    pub fiat_amount: String,

    pub crypto_asset: String,
    pub crypto_amount: String,

    pub status: RampStatus,

    pub timestamp: i64,

}

pub struct OfframpEvent{

    pub offramp_id: String,
    pub user_id: String,

    pub crypto_asset: String,
    pub crypto_amount: String,

    pub fiat_asset: String,
    pub fiat_amount: String,

    pub status: RampStatus,

    pub timestamp: i64,

}


#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum RampStatus {
    Pending,
    Processing,
    Completed,
    Failed,
    Cancelled,
}