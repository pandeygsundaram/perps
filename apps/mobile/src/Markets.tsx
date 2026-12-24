import React, { useEffect, useState } from "react";
import { Modal, Pressable, TextInput, View } from "react-native";
import { ChevronDown, ChevronLeft, Search, Star } from "lucide-react-native";
import { CoinIcon } from "./CoinIcon";
import { wsUrl } from "./api";
import { Button, Card, Col, Row, Screen, Segments, T } from "./components";
import { Candle, Depth, Market, money, Position } from "./exchange";
import { ChartStyle, PriceChart } from "./PriceChart";
import { useTheme } from "./theme";
import { useApi } from "./useApi";

type Trade = { symbol: string; trade_id: number; price: number; quantity: number; taker_side: string };
type Ticker = { symbol: string; last_price: number; high_24h: number; low_24h: number };
export function useMarketStream(markets: Market[], detailSymbol?: string) {
  const [quotes, setQuotes] = useState<Record<string, Ticker>>({});
  const [depth, setDepth] = useState<(Depth & { symbol: string })>();
  const [trades, setTrades] = useState<Trade[]>([]);
  useEffect(() => {
    setTrades([]);
    if (!markets.length) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket;
    function connect() {
      socket = new WebSocket(wsUrl);
      socket.onopen = () => {
        const params = markets.map(({ symbol }) => `ticker.${symbol}`);
        if (detailSymbol) params.push(`depth.${detailSymbol}`, `trades.${detailSymbol}`);
        if (active) socket.send(JSON.stringify({ method: "SUBSCRIBE", params }));
      };
      socket.onmessage = ({ data }) => {
        if (!active || typeof data !== "string") return;
        try {
          const { Ticker: ticker, Depth: snapshot, Trade: trade } = JSON.parse(data) as {
            Ticker?: Ticker; Depth?: Depth & { symbol: string }; Trade?: Trade;
          };
          if (trade && trade.symbol === detailSymbol) setTrades((previous) => [trade, ...previous].slice(0, 12));
          if (snapshot && snapshot.symbol === detailSymbol) setDepth(snapshot);
          if (ticker && Number.isFinite(ticker.last_price) && ticker.last_price > 0) {
            setQuotes((previous) => ({ ...previous, [ticker.symbol]: ticker }));
          }
        } catch {
          // Ignore messages outside the ticker protocol.
        }
      };
      socket.onclose = () => {
        if (!active) return;
        setQuotes({});
        setDepth(undefined);
        timer = setTimeout(connect, 3000);
      };
    }
    connect();
    return () => {
      active = false;
      clearTimeout(timer);
      socket.close();
    };
  }, [markets, detailSymbol]);
  return { quotes, trades, depth: depth?.symbol === detailSymbol ? depth : undefined };
}

export function MarketList({ markets, quotes, favorites, open, watchlist = false }: {
  markets: Market[]; quotes: Record<string, Ticker>; favorites: string[]; open: (market: Market) => void; watchlist?: boolean;
}) {
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const visible = markets.filter((market) => (
    (!watchlist && filter === "All" || favorites.includes(market.symbol)) &&
    `${market.name} ${market.pair} ${market.symbol}`.toLowerCase().includes(query.trim().toLowerCase())
  ));
  return (
    <Col gap={12}>
      {!watchlist && (
        <>
          <Row gap={8} style={{ backgroundColor: colors.sf, borderColor: colors.ln, borderWidth: 1, borderRadius: 24, paddingHorizontal: 12 }}>
            <Search size={15} color={colors.mu} />
            <TextInput accessibilityLabel="Search markets" placeholder="Search coins" placeholderTextColor={colors.mu}
              value={query} onChangeText={setQuery} style={{ flex: 1, paddingVertical: 10, color: colors.tx }} />
          </Row>
          <Segments items={["All", "Favorites"]} value={filter} onChange={setFilter} />
        </>
      )}
      {!watchlist && <Row style={{ justifyContent: "space-between" }}>
        <T size={9} family="mono" color={colors.mu}>NAME</T>
        <T size={9} family="mono" color={colors.mu}>PRICE</T>
      </Row>}
      {visible.map((market) => <MarketRow key={market.symbol} {...{ market, open }} quote={quotes[market.symbol]} />)}
      {!visible.length && <T color={colors.mu}>No matching markets.</T>}
    </Col>
  );
}

function MarketRow({ market, quote, open }: { market: Market; quote?: Ticker; open: (market: Market) => void }) {
  const { colors } = useTheme();
  const { data } = useApi<Candle[]>(`/markets/${market.symbol}/candles/1h`);
  const price = quote?.last_price ?? market.markPrice ?? data?.[0]?.close;
  const up = (data?.[0]?.close ?? 0) >= (data?.at(-1)?.open ?? 0);
  return (
    <Pressable accessibilityRole="button" onPress={() => open(market)}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, borderBottomWidth: 1, borderColor: colors.ln }}>
      <CoinIcon asset={market.pair.split("/")[0]} />
      <Col gap={1} style={{ flex: 1 }}><T weight={600}>{market.name}</T><T size={10} family="mono" color={colors.mu}>{market.pair}</T></Col>
      {data && data.length > 1 && <View style={{ width: 58 }}><PriceChart compact candles={[...data].reverse()} accent={up ? colors.up : colors.dn} height={26} /></View>}
      <T family="mono" weight={600} size={12} style={{ minWidth: 72, textAlign: "right" }}>{price === undefined ? "—" : money(price)}</T>
    </Pressable>
  );
}

const chartRanges = {
  "15m": { interval: "1m", duration: 15 * 60_000 },
  "1h": { interval: "1m", duration: 60 * 60_000 },
  "4h": { interval: "5m", duration: 4 * 60 * 60_000 },
  "1d": { interval: "15m", duration: 24 * 60 * 60_000 },
} as const;
type ChartRange = keyof typeof chartRanges;

export function MarketDetail({ market, token, quote, liveDepth, trades, favorite, toggleFavorite, back, trade }: {
  market: Market; token: string; quote?: Ticker; liveDepth?: Depth; trades: Trade[]; favorite: boolean; toggleFavorite: () => void;
  back: () => void; trade: (side: "LONG" | "SHORT") => void;
}) {
  const { colors } = useTheme();
  const [interval, setInterval] = useState<ChartRange>("4h");
  const [style, setStyle] = useState<ChartStyle>("Line");
  const [settings, setSettings] = useState(false);
  const [alternate, setAlternate] = useState(false);
  const [average, setAverage] = useState(false);
  const [volume, setVolume] = useState(true);
  const [tab, setTab] = useState("Order book");
  const [revision, setRevision] = useState(0);
  const base = `/markets/${market.symbol}`;
  const range = chartRanges[interval];
  const candles = useApi<Candle[]>(`${base}/candles/${range.interval}`, undefined, revision + (trades[0]?.trade_id ?? 0));
  const depth = useApi<Depth>(`${base}/depth`, undefined, revision);
  const position = useApi<Position | null>(`/positions/open/${market.symbol}`, token, revision);
  const latest = candles.data?.[0];
  const cutoff = Date.now() - range.duration;
  const windowCandles = (candles.data ?? []).filter(({ time }) => !(Date.parse(time) < cutoff));
  const opening = windowCandles.at(-1)?.open;
  const change = opening && latest ? (latest.close - opening) / opening * 100 : null;
  const orderBook = liveDepth ?? depth.data;
  const price = quote?.last_price ?? candles.data?.[0]?.close ?? market.markPrice ?? undefined;
  return (
    <Screen padding={16} top={10} gap={10} bottom={12} footer={<Row gap={10} style={{ padding: 14, borderTopWidth: 1, borderColor: colors.ln }}>
      <Button kind="buy" style={{ flex: 1 }} onPress={() => trade("LONG")}>Buy</Button>
      <Button kind="sell" style={{ flex: 1, backgroundColor: alternate ? "#e75259" : colors.sell }} onPress={() => trade("SHORT")}>Sell</Button>
    </Row>}>
      <Row gap={9}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={back} hitSlop={10}><ChevronLeft size={20} color={colors.tx} /></Pressable>
        <CoinIcon asset={market.pair.split("/")[0]} size={30} />
        <Col style={{ flex: 1 }}><T weight={600} size={16}>{market.pair}</T><T size={10} color={colors.mu}>{market.name} · Perpetual</T></Col>
        <Pressable accessibilityRole="button" accessibilityLabel={favorite ? "Remove favorite" : "Add favorite"} onPress={toggleFavorite} hitSlop={10}>
          <Star size={17} color={favorite ? colors.pr : colors.mu} fill={favorite ? colors.pr : "none"} />
        </Pressable>
      </Row>
      <Row style={{ justifyContent: "space-between" }}>
        <Col>
          <T family="heading" size={32} color={change !== null && change < 0 ? colors.dn : colors.up}>{price === undefined ? "—" : money(price)}</T>
          {change !== null && <T size={10} family="mono" color={change < 0 ? colors.dn : colors.up}>{change >= 0 ? "+" : ""}{change.toFixed(2)}% · {interval}</T>}
        </Col>
        {latest && <Col style={{ alignItems: "flex-end" }}>
          <T size={9} family="mono" color={colors.mu}>High {money(latest.high)}</T>
          <T size={9} family="mono" color={colors.mu}>Low {money(latest.low)}</T>
          <T size={9} family="mono" color={colors.mu}>Vol {latest.volume}</T>
        </Col>}
      </Row>
      <Row style={{ justifyContent: "space-between" }} gap={8}>
        <Segments items={["15m", "1h", "4h", "1d"]} value={interval} onChange={(value) => setInterval(value as ChartRange)} variant="range" />
        <Row gap={5}>
          <Pressable accessibilityRole="button" accessibilityLabel="Show OHLC chart"
            accessibilityState={{ selected: style === "OHLC" }} onPress={() => setStyle("OHLC")} hitSlop={4}
            style={{ paddingHorizontal: 8, paddingVertical: 8, borderRadius: 12, backgroundColor: style === "OHLC" ? colors.pr : colors.sf2 }}>
            <T size={11} color={style === "OHLC" ? colors.pt : colors.tx}>OHLC</T>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Chart settings" onPress={() => setSettings(true)}>
            <Row gap={4} style={{ paddingHorizontal: 8, paddingVertical: 8, borderRadius: 12, backgroundColor: colors.sf2 }}>
              <T size={11}>{style === "OHLC" ? "Style" : style}</T><ChevronDown size={11} color={colors.mu} />
            </Row>
          </Pressable>
        </Row>
      </Row>
      {candles.error ? <T color={colors.dn}>{candles.error}</T> : <PriceChart candles={[...windowCandles].reverse()} variant={style} {...{ alternate, average, volume }} />}
      <Segments items={["Order book", "Trades", "Info"]} value={tab} onChange={setTab} variant="ticket" />
      {tab === "Order book" ? (
        orderBook ? <Row gap={22} style={{ alignItems: "flex-start" }}>
          {(["bids", "asks"] as const).map((side) => (
            <Col key={side} gap={6} style={{ flex: 1 }}>
              <T size={10} color={colors.mu}>{side === "bids" ? "BIDS" : "ASKS"}</T>
              {orderBook[side].slice(0, 8).map((level) => <Row key={level.price} style={{ justifyContent: "space-between" }}>
                <T family="mono" size={11} color={side === "bids" ? colors.up : alternate ? "#e75259" : colors.dn}>{money(level.price)}</T>
                <T family="mono" size={11}>{level.quantity}</T>
              </Row>)}
              {!orderBook[side].length && <T size={12} color={colors.mu}>No levels</T>}
            </Col>
          ))}
        </Row> : <T>{depth.error || "Loading order book…"}</T>
      ) : tab === "Trades" ? (
        trades.length ? <Col gap={6}>{trades.map((trade) => <Row key={trade.trade_id} style={{ justifyContent: "space-between" }}>
          <T family="mono" size={11} color={trade.taker_side === "Buy" ? colors.up : colors.dn}>{trade.taker_side} · {money(trade.price)}</T>
          <T family="mono" size={11}>{trade.quantity}</T>
        </Row>)}</Col> : <T size={12} color={colors.mu}>Waiting for live trades…</T>
      ) : <Col gap={8}>
        <Row gap={8}><CoinIcon asset={market.pair.split("/")[1]} size={22} /><T size={12}>Quote currency · {market.pair.split("/")[1] ?? "—"}</T></Row>
        <T size={12}>{position.error || (position.data === undefined ? "Loading position…" : position.data === null ? "No open position." :
          `${position.data.qty > 0 ? "Long" : "Short"} · ${Math.abs(position.data.qty)} contracts at ${money(position.data.entry_price)}`)}</T>
        <Button kind="ghost" onPress={() => setRevision((value) => value + 1)}>Refresh</Button>
      </Col>}
      <Modal transparent animationType="slide" visible={settings} onRequestClose={() => setSettings(false)}>
        <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "#0008", padding: 12 }}>
          <Card>
            <T family="heading" size={24}>Chart settings</T>
            <Segments items={["Line", "Candles", "Hollow", "OHLC"]} value={style} onChange={(value) => setStyle(value as ChartStyle)} />
            <Segments items={["Teal / Amber", "Green / Red"]} value={alternate ? "Green / Red" : "Teal / Amber"} onChange={(value) => setAlternate(value === "Green / Red")} />
            <Row gap={10}>
              <Button kind={average ? "primary" : "ghost"} style={{ flex: 1 }} onPress={() => setAverage(!average)}>Moving average</Button>
              <Button kind={volume ? "primary" : "ghost"} style={{ flex: 1 }} onPress={() => setVolume(!volume)}>Volume</Button>
            </Row>
            <Button onPress={() => setSettings(false)}>Apply</Button>
          </Card>
        </View>
      </Modal>
    </Screen>
  );
}
