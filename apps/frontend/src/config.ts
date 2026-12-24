const stripTrailingSlash = (value: string) => value.replace(/\/+$/, "");

export const API_BASE_URL = "";
export const API_VERSION_PREFIX = "/api/v1";

export function apiUrl(path: string) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE_URL}${API_VERSION_PREFIX}${normalizedPath}`;
}

export const API_ROUTES = {
  signup: apiUrl("/signup"),
  signin: apiUrl("/signin"),
  onramp: apiUrl("/onramp"),
  order: apiUrl("/order"),
  close: apiUrl("/close"),
  cancel: apiUrl("/cancel"),
  balance: apiUrl("/balance"),
  orders: (market: string) =>
    `${apiUrl("/orders")}?market=${encodeURIComponent(market)}`,
  depth: (market: string) =>
    `${apiUrl("/depth")}?market=${encodeURIComponent(market)}`,
  position: (market: string) =>
    `${apiUrl("/position")}?market=${encodeURIComponent(market)}`,
  fills: (market: string) =>
    `${apiUrl("/fills")}?market=${encodeURIComponent(market)}`,
};

const envWsBaseUrl = process.env.NEXT_PUBLIC_WS_BASE_URL
  ? stripTrailingSlash(process.env.NEXT_PUBLIC_WS_BASE_URL)
  : "";

export const WS_BASE_URL = envWsBaseUrl || "wss://perps-ws.0xlocked.in/ws";
