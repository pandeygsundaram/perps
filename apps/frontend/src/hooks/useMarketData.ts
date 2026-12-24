"use client";

import { useState, useEffect, useCallback } from "react";
import { apiRequest } from "../api";
import { API_ROUTES } from "../config";
import { buildOrderBookSide } from "../utils/trading";
import type { DepthResponse, OrderBookLevel } from "../types/trading";

export type LastTrade = { price: number; qty: number; ts: number };

export function useMarketData(selectedMarket: string) {
  const [bids, setBids] = useState<OrderBookLevel[]>([]);
  const [asks, setAsks] = useState<OrderBookLevel[]>([]);
  const [maxTotalVolume, setMaxTotalVolume] = useState(1);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [lastTradedPrice, setLastTradedPrice] = useState(0);
  const [markPrice, setMarkPrice] = useState(0);
  const [lastTrade, setLastTrade] = useState<LastTrade | null>(null);

  const commitDepth = useCallback((nextBids: OrderBookLevel[], nextAsks: OrderBookLevel[]) => {
    setBids(nextBids);
    setAsks(nextAsks);

    const maxVol = Math.max(
      nextAsks.reduce((acc, l) => Math.max(acc, l.total), 0),
      nextBids.reduce((acc, l) => Math.max(acc, l.total), 0),
      1,
    );
    setMaxTotalVolume(maxVol);
  }, []);

  useEffect(() => {
    setLastTradedPrice(0);
    setMarkPrice(0);
    setLastTrade(null);
  }, [selectedMarket]);

  const applyDepth = useCallback((rawBids: unknown, rawAsks: unknown) => {
    const formattedAsks = buildOrderBookSide(rawAsks, "asc");
    const formattedBids = buildOrderBookSide(rawBids, "desc");

    commitDepth(formattedBids, [...formattedAsks].reverse());
  }, [commitDepth]);

  const fetchDepth = useCallback(async () => {
    try {
      const data = await apiRequest<DepthResponse>(API_ROUTES.depth(selectedMarket));
      applyDepth(data.bids, data.asks);
      if (data.markPrice && data.markPrice > 0) {
        setMarkPrice(data.markPrice);
      }
      if (data.lastTradedPrice && data.lastTradedPrice > 0) {
        setLastTradedPrice(data.lastTradedPrice);
      }
      setMarketError(null);
    } catch {
      setBids([]);
      setAsks([]);
      setMarketError(`${selectedMarket.replace("_", "-")} orderbook not yet initialized in the engine.`);
    }
  }, [applyDepth, selectedMarket]);

  // Load depth on mount and on market change
  useEffect(() => {
    commitDepth([], []);
    setMarketError(null);
    fetchDepth();
  }, [commitDepth, fetchDepth]);

  const applyTradeTick = useCallback((price: number, qty: number) => {
    setLastTradedPrice(price);
    setLastTrade({ price, qty, ts: Date.now() });
  }, []);

  // Updates mark price from the price poller ticker (no fill required)
  const applyTickerPrice = useCallback((price: number) => {
    setMarkPrice(price);
  }, []);

  return {
    bids,
    asks,
    maxTotalVolume,
    marketError,
    lastTradedPrice,
    markPrice,
    lastTrade,
    applyDepth,
    applyTradeTick,
    applyTickerPrice,
    fetchDepth,
  };
}
