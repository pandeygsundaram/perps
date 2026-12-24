export type Market = { symbol: string; pair: string; name: string; markPrice: number | null };
export type MarketCatalog = {
  simulated: boolean;
  markets: { symbol: string; mark_price: number | null; max_leverage: number }[];
};
const assetNames: Record<string, string> = {
  BTC: "Bitcoin", ETH: "Ether", SOL: "Solana", BNB: "BNB", XRP: "XRP", ADA: "Cardano",
};

export function formatMarket({ symbol, mark_price }: MarketCatalog["markets"][number]): Market {
  const quote = symbol.match(/(USDT|USDC)$/)?.[0];
  const base = quote ? symbol.slice(0, -quote.length) : symbol;
  return { symbol, pair: quote ? `${base}/${quote}` : symbol, name: assetNames[base] ?? base, markPrice: mark_price };
}
export type Balance = { available: number; locked: number };
export type Candle = { time: string; open: number; high: number; low: number; close: number; volume: number };
export type Level = { price: number; quantity: number };
export type Depth = { bids: Level[]; asks: Level[] };
export type Order = {
  id: string; market: string; side: string; type: string; price: number; qty: number;
  filled_qty: number; status: string; created_at: string;
};
export type Trigger = { id: string; input: { market: string; trigger_type: string; position_side: string; qty: number; trigger_price: number } };
export type Receipt = { id: string; status: string; filled_qty: number };
export type Fill = { id: string; market: string; price: number; qty: number; maker_order_id: string; taker_order_id: string; created_at: string };
export type Transaction = { id: string; market: string | null; type: string; amount: number; balance_after: number; created_at: string };
export type Position = { qty: number; entry_price: number; unrealized_pnl: number | null };
export const money = (cents: number) => (cents / 100).toLocaleString("en-US", {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
export const label = (value: string) => value.replace(/([a-z])([A-Z])/g, "$1 $2");
export const date = (value: string) => new Date(value).toLocaleString();
