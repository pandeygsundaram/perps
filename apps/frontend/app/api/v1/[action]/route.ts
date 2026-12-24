import type { NextRequest } from "next/server";

const origin = (process.env.API_INTERNAL_URL || "https://perps-api.0xlocked.in").replace(/\/+$/, "");
type Level = { price: number; quantity: number };

async function proxy(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const query = request.nextUrl.searchParams;
  const method = request.method;
  const body = method === "GET" ? {} : await request.json().catch(() => ({}));
  const market = encodeURIComponent(query.get("market") || body.market || "");
  const headers = new Headers({ "Content-Type": "application/json" });
  const token = request.headers.get("authorization");
  if (token) headers.set("Authorization", token);
  let path = "";
  let payload: object | undefined;
  switch (`${method} ${action}`) {
    case "GET markets": path = "/markets"; break;
    case "GET depth": path = `/markets/${market}/depth`; break;
    case "GET candles": {
      const interval = (query.get("interval") || "1m").toLowerCase();
      path = `/markets/${market}/candles/${encodeURIComponent(interval)}`;
      break;
    }
    case "POST signup":
    case "POST signin":
      path = action === "signup" ? "/signup" : "/login";
      payload = { username: body.email, password: body.password, ...(action === "signup" ? { name: body.name || body.email } : {}) };
      break;
    case "GET balance": path = "/balance/equity"; break;
    case "GET orders": path = `/orders/open/${market}`; break;
    case "GET position": path = `/positions/open/${market}`; break;
    case "GET fills": path = "/fills"; break;
    case "POST order": {
      const limit = body.ordertype === "Limit";
      const price = Math.round(Number(body.price) * 100);
      if (!Number.isSafeInteger(body.qty) || body.qty <= 0 || !Number.isSafeInteger(body.leverage) || body.leverage <= 0 ||
          (limit && (!Number.isSafeInteger(price) || price <= 0))) {
        return Response.json({ error: "Use whole contracts and leverage, and a valid limit price." }, { status: 400 });
      }
      path = "/orders";
      payload = { market: body.market, qty: body.qty, leverage: body.leverage, side: body.side, order_type: body.ordertype, ...(limit ? { price } : {}) };
      break;
    }
    case "POST close":
      path = `/positions/${market}/close`;
      payload = {};
      break;
    case "POST cancel":
      path = "/order";
      payload = { order_id: body.orderId };
      break;
    case "POST onramp":
      path = "/balance/onramp";
      payload = { amount: Math.round(Number(body.amount) * 100) };
      break;
    default: return Response.json({ error: "Unknown API route." }, { status: 404 });
  }
  try {
    const upstream = await fetch(`${origin}${path}`, {
      method: action === "cancel" ? "DELETE" : method,
      headers,
      body: payload ? JSON.stringify(payload) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) return Response.json(data || { error: "Backend request failed." }, { status: upstream.status });
    switch (action) {
      case "markets": return Response.json({ success: true, ...data });
      case "signin":
      case "signup": return Response.json({ success: true, token: data.token });
      case "balance": return Response.json({ success: true, balance: { available: data.available / 100, locked: data.locked / 100 } });
      case "depth": {
        const levels = (rows: Level[]) => rows.map(({ price, quantity }) => [price / 100, quantity]);
        return Response.json({ success: true, bids: levels(data.bids), asks: levels(data.asks) });
      }
      case "candles": return Response.json({ success: true, candles: data.slice(0, Number(query.get("limit")) || 200).reverse().map((row: { open: number; high: number; low: number; close: number; volume: number }) => ({ ...row, open: row.open / 100, high: row.high / 100, low: row.low / 100, close: row.close / 100 })) });
      case "orders": return Response.json({ success: true, orders: data.map((order: { price: number; filled_qty: number }) => ({ ...order, price: order.price / 100, filledQty: order.filled_qty })) });
      case "position": return Response.json({ success: true, position: data && { market: data.market, type: data.qty < 0 ? "SHORT" : "LONG", qty: Math.abs(data.qty), margin: data.margin / 100, averagePrice: data.entry_price / 100 } });
      case "fills": return Response.json({ success: true, fills: data.filter((fill: { market: string }) => fill.market === query.get("market")).map((fill: { price: number; qty: number; created_at: string }) => ({ ...fill, price: String(fill.price / 100), qty: String(fill.qty), createdAt: fill.created_at })) });
      default: return Response.json({ success: true, data });
    }
  } catch {
    return Response.json({ error: "Unable to reach the trading backend." }, { status: 502 });
  }
}

export { proxy as GET, proxy as POST };
