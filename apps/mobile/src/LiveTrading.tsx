import React, { useEffect, useRef, useState } from "react";
import { TextInput } from "react-native";
import { request } from "./api";
import { Button, Col, Row, Segments, T } from "./components";
import { useTheme } from "./theme";

type OpenOrder = { id: string; side: string; price: number; qty: number };
type Fill = { id: string; market: string; price: number; qty: number };
type Position = { qty: number; entry_price: number };

export function LiveTrading({ market, token, onChange }: {
  market: string;
  token: string;
  onChange: () => void;
}) {
  const { colors } = useTheme();
  const [side, setSide] = useState("LONG");
  const [type, setType] = useState("Limit");
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState("");
  const [leverage, setLeverage] = useState("1");
  const [fills, setFills] = useState<Fill[] | null>(null);
  const [fillsError, setFillsError] = useState("");
  const [orders, setOrders] = useState<OpenOrder[] | null>(null);
  const [position, setPosition] = useState<Position | null | undefined>();
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const symbol = encodeURIComponent(market);
    const init = { signal: controller.signal, headers: { Authorization: `Bearer ${token}` } };
    Promise.all([
      request<OpenOrder[]>(`/orders/open/${symbol}`, init),
      request<Position | null>(`/positions/open/${symbol}`, init),
    ]).then(([open, current]) => {
      if (!controller.signal.aborted) {
        setOrders(open);
        setPosition(current);
        setLoadError("");
      }
    }).catch((cause: Error) => {
      if (!controller.signal.aborted) setLoadError(cause.message);
    });
    request<Fill[]>("/fills", init).then((data) => {
      if (controller.signal.aborted) return;
      setFills(data.filter((fill) => fill.market === market));
      setFillsError("");
    }).catch((cause: Error) => {
      if (!controller.signal.aborted) setFillsError(cause.message);
    });
    return () => controller.abort();
  }, [market, token, revision]);

  async function mutate(method: "POST" | "DELETE", body: object) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await request("/order", {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ market, ...body }),
      });
      setNotice(method === "POST" ? "Order accepted." : "Order cancelled.");
      if (method === "POST") setQuantity("");
      onChange();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Order request failed.");
    } finally {
      setRevision((value) => value + 1);
      pending.current = false;
      setBusy(false);
      setConfirming(false);
    }
  }

  function review() {
    setNotice("");
    const inputs = [quantity, leverage, ...(type === "Limit" ? [price] : [])];
    if (inputs.some((value) => !Number.isFinite(Number(value)) || Number(value) <= 0)) {
      setError("Enter positive values for quantity, leverage, and limit price.");
      return;
    }
    if (!Number.isSafeInteger(Number(quantity)) || !Number.isSafeInteger(Number(leverage)) ||
        (type === "Limit" && (!/^\d+(?:\.\d{1,2})?$/.test(price) || !Number.isSafeInteger(Math.round(Number(price) * 100))))) {
      setError("Use whole contracts and leverage, and a limit price with up to two decimals.");
      return;
    }
    setError("");
    setConfirming(true);
  }

  const inputStyle = { borderWidth: 1, borderColor: colors.ln, borderRadius: 12, color: colors.tx, padding: 12 };
  return (
    <Col gap={14}>
      <T family="heading" size={24} weight={600}>New order</T>
      {confirming ? (
        <>
          <T>{type} {side.toLowerCase()} · {quantity} contracts · {leverage}×{type === "Limit" ? ` · price ${price}` : ""}</T>
          <Button onPress={() => void mutate("POST", {
            side, order_type: type.toUpperCase(), qty: Number(quantity), leverage: Number(leverage),
            ...(type === "Limit" ? { price: Math.round(Number(price) * 100) } : {}),
          })}>{busy ? "Submitting…" : "Confirm order"}</Button>
          {!busy && <Button kind="ghost" onPress={() => setConfirming(false)}>Edit order</Button>}
        </>
      ) : (
        <>
          <Segments items={["LONG", "SHORT"]} value={side} onChange={setSide} />
          <Segments items={["Limit", "Market"]} value={type} onChange={setType} />
          <TextInput accessibilityLabel="Quantity" style={inputStyle} placeholderTextColor={colors.mu} placeholder="Quantity" keyboardType="decimal-pad" value={quantity} onChangeText={setQuantity} />
          {type === "Limit" && <TextInput accessibilityLabel="Limit price" style={inputStyle} placeholderTextColor={colors.mu} placeholder="Limit price" keyboardType="decimal-pad" value={price} onChangeText={setPrice} />}
          <T>Leverage</T>
          <TextInput accessibilityLabel="Leverage" style={inputStyle} keyboardType="decimal-pad" value={leverage} onChangeText={setLeverage} />
          <Button onPress={review}>Review order</Button>
        </>
      )}
      {!!notice && <T>{notice}</T>}
      {!!error && <T color={colors.dn}>{error}</T>}
      <T family="heading" size={24} weight={600}>Position and open orders</T>
      <Button kind="ghost" onPress={() => setRevision((value) => value + 1)}>Refresh account</Button>
      {!!loadError && <T color={colors.dn}>{loadError}</T>}
      <T>{position ? `${position.qty > 0 ? "Long" : "Short"} · ${Math.abs(position.qty)} at ${position.entry_price / 100}` : position === null ? "No open position" : "Position unavailable"}</T>
      {orders?.map((order) => (
        <Row key={order.id} style={{ justifyContent: "space-between", alignItems: "center" }}>
          <T>{order.side} · {order.qty} at {order.price / 100}</T>
          {!busy && <Button kind="ghost" onPress={() => void mutate("DELETE", { order_id: order.id })}>Cancel order</Button>}
        </Row>
      ))}
      {orders?.length === 0 && <T>No open orders</T>}
      <T family="heading" size={24} weight={600}>Recent fills</T>
      {!!fillsError && <T color={colors.dn}>{fillsError}</T>}
      {fills?.map((fill) => (
        <T key={fill.id}>{fill.qty} at {fill.price / 100}</T>
      ))}
      {fills?.length === 0 && <T>No fills for this market</T>}
    </Col>
  );
}
