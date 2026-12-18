use serde::Deserialize;

#[cfg(test)]
#[derive(Debug, Deserialize)]
pub struct ExchangeInfo {
    pub symbols: Vec<BinanceSymbol>,
}

#[cfg(test)]
#[derive(Debug, Deserialize)]
pub struct BinanceSymbol {
    pub symbol: String,

    #[serde(rename = "baseAsset")]
    pub base_asset: String,

    #[serde(rename = "quoteAsset")]
    pub quote_asset: String,

    #[serde(rename = "contractType")]
    pub contract_type: String,

    pub status: String,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
pub struct WsMessage {
    pub stream: String,
    pub data: PriceData,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
pub struct PriceData {
    #[serde(rename = "e")]
    pub event_type: String,

    #[serde(rename = "E")]
    pub event_time: u64,

    #[serde(rename = "s")]
    pub symbol: String,

    #[serde(rename = "p")]
    pub price: String,
}

#[cfg(test)]
#[derive(Debug, Clone, Deserialize)]
pub struct PriceEvent {
    pub market: String,
    pub price: f64,
    pub timestamp: u64,
}
