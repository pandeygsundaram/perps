use serde::{Deserialize, Serialize};

pub const DEMO_MARKETS: [&str; 6] = [
    "BTCUSDT", "ETHUSDT", "SOLUSDC", "BNBUSDT", "XRPUSDT", "ADAUSDT",
];

pub const COMMANDS: &str = "engine:commands";
pub const EVENTS: &str = "engine:events";
pub const REPLIES: &str = "engine:acks";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Side {
    #[serde(alias = "Long", alias = "Buy")]
    Long,
    #[serde(alias = "Short", alias = "Sell")]
    Short,
}

impl Side {
    pub fn sign(self) -> i64 {
        match self {
            Self::Long => 1,
            Self::Short => -1,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum OrderType {
    #[serde(alias = "Limit")]
    Limit,
    #[serde(alias = "Market")]
    Market,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrderInput {
    #[serde(alias = "market_id")]
    pub market: String,
    pub side: Side,
    #[serde(alias = "type")]
    pub order_type: OrderType,
    #[serde(default)]
    pub price: i64,
    pub qty: i64,
    #[serde(default = "one")]
    pub leverage: i64,
    #[serde(default)]
    pub max_slippage: i64,
    #[serde(default)]
    pub post_only: bool,
    #[serde(default)]
    pub reduce_only: bool,
}

fn one() -> i64 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Request {
    pub request_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idempotency_key: Option<String>,
    #[serde(default)]
    pub user_id: i32,
    #[serde(flatten)]
    pub command: Command,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "command")]
pub enum Command {
    AddBalance {
        amount: i64,
    },
    WithdrawBalance {
        amount: i64,
    },
    GetBalance,
    CreateOrder(OrderInput),
    CancelOrder {
        order_id: String,
    },
    ClosePosition {
        market: String,
        #[serde(default)]
        max_slippage: i64,
    },
    GetPositions,
    GetMarkets,
    DemoMarketTick {
        market: String,
        maker: i32,
        taker: i32,
        quote: bool,
    },
    GetOrderbook {
        market: String,
    },
    ApplyFunding {
        market: String,
        period: i64,
        rate_ppm: i64,
    },
    AddMarket {
        #[serde(alias = "market_id")]
        market: String,
        initial_price: i64,
        max_leverage: i64,
    },
    MarkPrice {
        market: String,
        price: i64,
        #[serde(default)]
        source_timestamp: i64,
    },
    AddTrigger(TriggerInput),
    CancelTrigger {
        #[serde(alias = "order_id")]
        trigger_id: String,
    },
    GetTriggers {
        market: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Reply {
    pub request_id: String,
    pub result: Result<serde_json::Value, String>,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct Balance {
    pub available: i64,
    pub locked: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Position {
    pub user_id: i32,
    pub market: String,
    pub qty: i64,
    pub entry_price: i64,
    #[serde(default)]
    pub entry_notional: Option<i64>,
    pub margin: i64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PositionView {
    #[serde(flatten)]
    pub position: Position,
    pub mark_price: Option<i64>,
    pub unrealized_pnl: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Depth {
    pub symbol: String,
    pub bids: Vec<DepthLevel>,
    pub asks: Vec<DepthLevel>,
    pub timestamps: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct DepthLevel {
    pub price: i64,
    pub quantity: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Status {
    Open,
    PartiallyFilled,
    Filled,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Order {
    pub id: String,
    pub user_id: i32,
    pub input: OrderInput,
    pub filled_qty: i64,
    pub status: Status,
    pub reserved: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Fill {
    pub market: String,
    pub maker_id: i32,
    pub taker_id: i32,
    pub maker_order_id: String,
    pub taker_order_id: String,
    pub side: Side,
    pub price: i64,
    pub qty: i64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub enum LedgerKind {
    Onramp,
    Offramp,
    RealizedPnl,
    Liquidation,
    FundingPayment,
    FundingDeduction,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", content = "data")]
pub enum EventData {
    Order(Order),
    Fill(Fill),
    Position(Position),
    Ledger {
        user_id: i32,
        market: Option<String>,
        kind: LedgerKind,
        amount: i64,
        balance_after: i64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Event {
    pub id: String,
    pub sequence: u64,
    pub timestamp: i64,
    pub data: EventData,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TriggerKind {
    StopLoss,
    TakeProfit,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TriggerInput {
    pub market: String,
    pub trigger_type: TriggerKind,
    pub trigger_price: i64,
    pub qty: i64,
    pub position_side: Side,
    #[serde(default = "trigger_slippage")]
    pub max_slippage: i64,
}

fn trigger_slippage() -> i64 {
    1000
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Trigger {
    pub id: String,
    pub user_id: i32,
    pub input: TriggerInput,
}
