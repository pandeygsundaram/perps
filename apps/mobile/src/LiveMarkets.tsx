import React, { useEffect, useState } from "react";
import { LiveTrading } from "./LiveTrading";
import { request, wsUrl } from "./api";
import { Button, Col, Row, Screen, T } from "./components";

type Level = { price: number; quantity: number };
type Depth = { bids: Level[]; asks: Level[] };
const markets = ["BTCUSDT", "ETHUSDT", "SOLUSDC"];
type Snapshot = Depth & { close?: number };

export function LiveMarkets({ footer, token, onTrade }: { footer: React.ReactNode; token: string; onTrade: () => void }) {
  const [market, setMarket] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [quote, setQuote] = useState<number | null>(null);
  const [streamStatus, setStreamStatus] = useState("Connecting");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        if (!market) return;
        const path = `/markets/${encodeURIComponent(market)}`;
        const [depth, candles] = await Promise.all([
          request<Depth>(`${path}/depth`, { signal }),
          request<{ close: number }[]>(`${path}/candles/1m`, { signal }),
        ]);
        if (!signal.aborted) setSnapshot({
          ...depth,
          close: candles[0] ? Number(candles[0].close) / 100 : undefined,
        });
      } catch (cause) {
        if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to load markets.");
      }
    }
    void load();
    return () => controller.abort();
  }, [market, revision]);

  useEffect(() => {
    if (!market) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    let socket: WebSocket;
    function connect() {
      if (closed) return;
      setStreamStatus("Connecting");
      socket = new WebSocket(wsUrl);
      socket.onopen = () => {
        if (closed) return;
        setStreamStatus("Connected");
        socket.send(JSON.stringify({ method: "SUBSCRIBE", params: [`ticker.${market}`] }));
      };
      socket.onmessage = ({ data }) => {
        if (closed || typeof data !== "string") return;
        try {
          const message = JSON.parse(data);
          if (message.Ticker?.symbol !== market) return;
          const price = Number(message.Ticker.last_price) / 100;
          if (Number.isFinite(price) && price > 0) setQuote(price);
        } catch {
          return;
        }
      };
      socket.onclose = () => {
        if (closed) return;
        setStreamStatus("Reconnecting");
        timer = setTimeout(connect, 3000);
      };
    }
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, [market, token]);

  function select(next: string | null) {
    setError("");
    setSnapshot(null);
    setQuote(null);
    setStreamStatus("Connecting");
    setMarket(next);
  }

  return (
    <Screen footer={footer}>
      <T family="heading" size={32} weight={600}>{market ? market.replace("_", " / ") : "Perpetual markets"}</T>
      {market && <T>Price feed · {streamStatus}{quote === null ? "" : ` · ${quote.toLocaleString()}`}</T>}
      {market && <Button kind="ghost" onPress={() => select(null)}>Back to markets</Button>}
      <Button kind="ghost" onPress={() => {
        setError("");
        setRevision((value) => value + 1);
      }}>Refresh</Button>
      {error ? <T>{error}</T> : market ? (
        snapshot ? (
          <>
            <T>Last candle close · {snapshot.close?.toLocaleString() ?? "Unavailable"}</T>
            {(["asks", "bids"] as const).map((side) => (
              <Col key={side} gap={8}>
                <T weight={600}>{side === "asks" ? "Asks" : "Bids"}</T>
                {snapshot[side].length ? snapshot[side].slice(0, 8).map(({ price, quantity }) => (
                  <Row key={price} style={{ justifyContent: "space-between" }}>
                    <T family="mono">{(price / 100).toLocaleString()}</T>
                    <T family="mono">{quantity.toLocaleString()}</T>
                  </Row>
                )) : <T>No orders at this time.</T>}
              </Col>
            ))}
          </>
        ) : <T>Loading market…</T>
      ) : (
        markets.map((symbol) => (
          <Button key={symbol} kind="ghost" onPress={() => select(symbol)}>{symbol.replace("_", " / ")}</Button>
        ))
      )}
      {market && <LiveTrading key={market} market={market} token={token} onChange={onTrade} />}
    </Screen>
  );
}
