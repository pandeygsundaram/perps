import React, { useEffect, useState } from "react";
import { Modal, Pressable, TextInput, View } from "react-native";
import { wsUrl } from "./api";
import { Button, Card, Col, Row, Screen, Segments, T } from "./components";
import { Candle, Depth, Market, money, Position } from "./exchange";
import { ChartStyle, PriceChart } from "./PriceChart";
import { useTheme } from "./theme";
import { useApi } from "./useApi";

type Ticker = { symbol: string; last_price: number; high_24h: number; low_24h: number };
export function useMarketStream(markets: Market[], detailSymbol?: string) {
  const [quotes, setQuotes] = useState<Record<string, Ticker>>({});
  const [depth, setDepth] = useState<(Depth & { symbol: string })>();
  useEffect(() => {
    if (!markets.length) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket;
    function connect() {
      socket = new WebSocket(wsUrl);
      socket.onopen = () => {
        const params = markets.map(({ symbol }) => `ticker.${symbol}`);
        if (detailSymbol) params.push(`depth.${detailSymbol}`);
        if (active) socket.send(JSON.stringify({ method: "SUBSCRIBE", params }));
      };
      socket.onmessage = ({ data }) => {
        if (!active || typeof data !== "string") return;
        try {
          const { Ticker: ticker, Depth: snapshot } = JSON.parse(data) as {
            Ticker?: Ticker; Depth?: Depth & { symbol: string };
          };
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
  return { quotes, depth: depth?.symbol === detailSymbol ? depth : undefined };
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
          <TextInput accessibilityLabel="Search markets" placeholder="Search coins" placeholderTextColor={colors.mu}
            value={query} onChangeText={setQuery} style={{ backgroundColor: colors.sf, borderRadius: 24, padding: 14, color: colors.tx }} />
          <Segments items={["All", "Favorites"]} value={filter} onChange={setFilter} />
        </>
      )}
      {visible.map((market) => <MarketRow key={market.symbol} {...{ market, open }} quote={quotes[market.symbol]} />)}
      {!visible.length && <T color={colors.mu}>No matching markets.</T>}
    </Col>
  );
}

function MarketRow({ market, quote, open }: { market: Market; quote?: Ticker; open: (market: Market) => void }) {
  const { colors } = useTheme();
  const { data } = useApi<Candle[]>(`/markets/${market.symbol}/candles/1h`);
  const price = quote?.last_price ?? market.markPrice ?? data?.[0]?.close;
  return (
    <Pressable accessibilityRole="button" onPress={() => open(market)}
      style={{ flexDirection: "row", gap: 10, alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.ln }}>
      <View style={{ width: 35, height: 35, borderRadius: 18, backgroundColor: colors.sf2, alignItems: "center", justifyContent: "center" }}>
        <T color={colors.pr} weight={600}>{market.name[0]}</T>
      </View>
      <Col gap={3} style={{ flex: 1 }}><T weight={600}>{market.name}</T><T size={11} color={colors.mu}>{market.pair}</T></Col>
      {data && data.length > 1 && <View style={{ width: 60 }}><PriceChart candles={[...data].reverse()} height={32} /></View>}
      <T family="mono" size={12}>{price === undefined ? "—" : money(price)}</T>
    </Pressable>
  );
}

export function MarketDetail({ market, token, quote, liveDepth, favorite, toggleFavorite, back, trade }: {
  market: Market; token: string; quote?: Ticker; liveDepth?: Depth; favorite: boolean; toggleFavorite: () => void;
  back: () => void; trade: (side: "LONG" | "SHORT") => void;
}) {
  const { colors } = useTheme();
  const [interval, setInterval] = useState("4h");
  const [style, setStyle] = useState<ChartStyle>("Line");
  const [settings, setSettings] = useState(false);
  const [alternate, setAlternate] = useState(false);
  const [average, setAverage] = useState(false);
  const [volume, setVolume] = useState(true);
  const [tab, setTab] = useState("Order book");
  const [revision, setRevision] = useState(0);
  const base = `/markets/${market.symbol}`;
  const candles = useApi<Candle[]>(`${base}/candles/${interval}`, undefined, revision);
  const depth = useApi<Depth>(`${base}/depth`, undefined, revision);
  const position = useApi<Position | null>(`/positions/open/${market.symbol}`, token, revision);
  const orderBook = liveDepth ?? depth.data;
  const price = quote?.last_price ?? candles.data?.[0]?.close ?? market.markPrice ?? undefined;
  return (
    <Screen bottom={20} footer={<Row gap={10} style={{ padding: 16, borderTopWidth: 1, borderColor: colors.ln }}>
      <Button kind="buy" style={{ flex: 1 }} onPress={() => trade("LONG")}>Buy · Long</Button>
      <Button kind="sell" style={{ flex: 1 }} onPress={() => trade("SHORT")}>Sell · Short</Button>
    </Row>}>
      <Row gap={10} style={{ alignItems: "center" }}>
        <Button kind="ghost" style={{ width: 48 }} onPress={back}>‹</Button>
        <Col gap={3} style={{ flex: 1 }}><T weight={600} size={19}>{market.pair}</T><T size={11} color={colors.mu}>{market.name} · Perpetual</T></Col>
        <Button kind="ghost" style={{ width: 54 }} onPress={toggleFavorite}>{favorite ? "★" : "☆"}</Button>
      </Row>
      <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
        <T family="heading" size={32} color={colors.up}>{price === undefined ? "—" : money(price)}</T>
        {quote && <Col gap={4}><T size={10} color={colors.mu}>24h high · {money(quote.high_24h)}</T><T size={10} color={colors.mu}>24h low · {money(quote.low_24h)}</T></Col>}
      </Row>
      <Segments items={["15m", "1h", "4h", "1d"]} value={interval} onChange={setInterval} variant="range" />
      <Button kind="ghost" onPress={() => setSettings(true)}>{style} · Chart settings</Button>
      {candles.error ? <T color={colors.dn}>{candles.error}</T> : <PriceChart candles={[...(candles.data ?? [])].reverse()} variant={style} {...{ alternate, average, volume }} />}
      <Segments items={["Order book", "Position"]} value={tab} onChange={setTab} />
      {tab === "Order book" ? (
        orderBook ? <Row gap={22}>
          {(["bids", "asks"] as const).map((side) => (
            <Col key={side} gap={8} style={{ flex: 1 }}>
              <T weight={600}>{side === "bids" ? "Bids" : "Asks"}</T>
              {orderBook[side].slice(0, 8).map((level) => <Row key={level.price} style={{ justifyContent: "space-between" }}>
                <T family="mono" size={11} color={side === "bids" ? colors.up : colors.dn}>{money(level.price)}</T>
                <T family="mono" size={11}>{level.quantity}</T>
              </Row>)}
              {!orderBook[side].length && <T size={12} color={colors.mu}>No levels</T>}
            </Col>
          ))}
        </Row> : <T>{depth.error || "Loading order book…"}</T>
      ) : <T>{position.error || (position.data === undefined ? "Loading position…" : position.data === null ? "No open position." :
        `${position.data.qty > 0 ? "Long" : "Short"} · ${Math.abs(position.data.qty)} contracts at ${money(position.data.entry_price)}`)}</T>}
      <Button kind="ghost" onPress={() => setRevision((value) => value + 1)}>Refresh</Button>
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
            <Button onPress={() => setSettings(false)}>Done</Button>
          </Card>
        </View>
      </Modal>
    </Screen>
  );
}
