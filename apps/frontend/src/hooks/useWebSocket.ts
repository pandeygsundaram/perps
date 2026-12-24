"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { WS_BASE_URL } from "../config";
import type { WsStatus } from "../types/trading";

interface WsHandlers {
  onDepth: (rawBids: unknown, rawAsks: unknown) => void;
  onTrade: (price: number, qty: number) => void;
  onOrderEvent: (orderId: string) => void;
  onTicker?: (price: number) => void;
}

export function useWebSocket(
  selectedMarket: string,
  token: string | null,
  handlers: WsHandlers,
) {
  const [wsStatus, setWsStatus] = useState<WsStatus>("connecting");
  const wsRef = useRef<WebSocket | null>(null);
  const handlersRef = useRef(handlers);
  const marketRef = useRef(selectedMarket);
  const subscribedMarketRef = useRef<string | null>(null);
  handlersRef.current = handlers;
  marketRef.current = selectedMarket;

  const sendMarketSubscription = useCallback((
    method: "SUBSCRIBE" | "UNSUBSCRIBE",
    market: string,
  ) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        method,
        params: [`depth.${market}`, `trades.${market}`, `ticker.${market}`],
      }));
    }
  }, []);

  const subscribeCurrentMarket = useCallback(() => {
    const ws = wsRef.current;
    const market = marketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    sendMarketSubscription("SUBSCRIBE", market);
    subscribedMarketRef.current = market;
  }, [sendMarketSubscription]);

  // Re-subscribe when market changes (without reconnecting)
  useEffect(() => {
    const previousMarket = subscribedMarketRef.current;
    if (previousMarket && previousMarket !== selectedMarket) {
      sendMarketSubscription("UNSUBSCRIBE", previousMarket);
      subscribedMarketRef.current = null;
    }
    subscribeCurrentMarket();
  }, [selectedMarket, sendMarketSubscription, subscribeCurrentMarket]);

  // Connect once on mount, disconnect on unmount
  useEffect(() => {
    const tok = token || localStorage.getItem("token");
    if (!tok) return;

    setWsStatus("connecting");
    const ws = new WebSocket(WS_BASE_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsStatus("connected");
      subscribeCurrentMarket();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string);
        const currentMarket = marketRef.current;
        if (msg.Ticker?.symbol === currentMarket) {
          handlersRef.current.onTicker?.(Number(msg.Ticker.last_price) / 100);
        } else if (msg.Depth?.symbol === currentMarket) {
          const levels = (rows: { price: number; quantity: number }[]) =>
            rows.map(({ price, quantity }) => [price / 100, quantity]);
          handlersRef.current.onDepth(levels(msg.Depth.bids), levels(msg.Depth.asks));
        } else if (msg.Trade?.symbol === currentMarket) {
          handlersRef.current.onTrade(Number(msg.Trade.price) / 100, Number(msg.Trade.quantity));
        }
      } catch (err) {
        console.error("WS parse error", err);
      }
    };

    ws.onclose = () => {
      if (wsRef.current === ws) setWsStatus("disconnected");
    };
    ws.onerror = () => {
      if (wsRef.current === ws) setWsStatus("disconnected");
    };

    return () => {
      subscribedMarketRef.current = null;
      ws.close();
      wsRef.current = null;
    };
    // Only connect on mount/unmount; market changes handled above
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return { wsStatus };
}
