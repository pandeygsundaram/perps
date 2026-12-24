export const stocks = [
  {
    symbol: "AAPL",
    name: "Apple Inc.",
    sector: "Technology",
    price: 182.4,
    change: 1.24,
    shares: 12,
    gain: 8.6,
  },
  {
    symbol: "NVDA",
    name: "NVIDIA Corp.",
    sector: "Semiconductors",
    price: 482.1,
    change: 3.07,
    shares: 8,
    gain: 24.3,
  },
  {
    symbol: "TSLA",
    name: "Tesla Inc.",
    sector: "Automotive",
    price: 241.95,
    change: -2.18,
    shares: 5,
    gain: -4.2,
  },
  {
    symbol: "MSFT",
    name: "Microsoft",
    sector: "Technology",
    price: 378.62,
    change: 0.64,
    shares: 10,
    gain: 12.1,
  },
  {
    symbol: "AMZN",
    name: "Amazon.com",
    sector: "Commerce",
    price: 151.2,
    change: -0.42,
    shares: 6,
    gain: 6.4,
  },
  {
    symbol: "GOOGL",
    name: "Alphabet",
    sector: "Internet",
    price: 139.88,
    change: 0.91,
    shares: 0,
    gain: 0,
  },
  {
    symbol: "META",
    name: "Meta Platforms",
    sector: "Internet",
    price: 338.05,
    change: 1.77,
    shares: 0,
    gain: 0,
  },
  {
    symbol: "NFLX",
    name: "Netflix",
    sector: "Entertainment",
    price: 468.3,
    change: -1.05,
    shares: 0,
    gain: 0,
  },
];
export type Stock = (typeof stocks)[number];
export type Route =
  | "Welcome"
  | "SignIn"
  | "Home"
  | "Markets"
  | "Detail"
  | "Ticket"
  | "Placed"
  | "Portfolio"
  | "Orders"
  | "Profile";
export type Side = "Buy" | "Sell";
export type OrderType = "Market" | "Limit" | "Stop";
export type Order = {
  id: string;
  symbol: string;
  side: Side;
  quantity: number;
  type: OrderType;
  price: number;
  time: string;
  day: string;
  status: "OPEN" | "EXECUTED" | "CANCELLED";
};
export const initialOrders: Order[] = [
  {
    id: "1",
    symbol: "AAPL",
    side: "Buy",
    quantity: 10,
    type: "Limit",
    price: 180,
    time: "09:42",
    day: "Today",
    status: "OPEN",
  },
  {
    id: "2",
    symbol: "TSLA",
    side: "Sell",
    quantity: 5,
    type: "Stop",
    price: 230,
    time: "09:15",
    day: "Today",
    status: "OPEN",
  },
  {
    id: "3",
    symbol: "NVDA",
    side: "Buy",
    quantity: 2,
    type: "Market",
    price: 482.1,
    time: "08:58",
    day: "Today",
    status: "EXECUTED",
  },
  {
    id: "4",
    symbol: "MSFT",
    side: "Buy",
    quantity: 4,
    type: "Market",
    price: 378.62,
    time: "15:20",
    day: "Yesterday",
    status: "EXECUTED",
  },
  {
    id: "5",
    symbol: "AMZN",
    side: "Sell",
    quantity: 6,
    type: "Limit",
    price: 155,
    time: "11:03",
    day: "Yesterday",
    status: "EXECUTED",
  },
  {
    id: "6",
    symbol: "META",
    side: "Buy",
    quantity: 3,
    type: "Limit",
    price: 330,
    time: "10:12",
    day: "Yesterday",
    status: "CANCELLED",
  },
];
export const money = (value: number) =>
  "$" +
  value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
export const percent = (value: number) =>
  `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(2)}%`;
