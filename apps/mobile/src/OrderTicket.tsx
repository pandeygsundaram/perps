import React, { useRef, useState } from "react";
import { Pressable, TextInput } from "react-native";
import { ChevronLeft } from "lucide-react-native";
import { CoinIcon } from "./CoinIcon";
import { mutationKey, request } from "./api";
import { Button, Card, Col, Row, Screen, Segments, T } from "./components";
import { Balance, Candle, Market, money, Receipt } from "./exchange";
import { PriceChart } from "./PriceChart";
import { useTheme } from "./theme";
import { useApi } from "./useApi";

export function OrderTicket({ market, token, balance, initialSide, back, complete }: {
  market: Market; token: string; balance?: Balance; initialSide: "LONG" | "SHORT";
  back: () => void; complete: (receipt: Receipt) => void;
}) {
  const { colors } = useTheme();
  const candles = useApi<Candle[]>(`/markets/${market.symbol}/candles/1m`);
  const [side, setSide] = useState(initialSide);
  const [type, setType] = useState("Market");
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState("");
  const [leverage, setLeverage] = useState("1");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<{ path: string; body: string; key: string }>();
  const pending = useRef(false);
  const buy = side === "LONG";
  const qty = Number(quantity);
  const multiplier = Number(leverage);
  const cents = Math.round(Number(price) * 100);
  const referencePrice = type === "Market" ? candles.data?.[0]?.close : cents || undefined;
  const kind = buy ? "buy" : "sell";

  function prepare() {
    if (!Number.isSafeInteger(qty) || qty <= 0 || (type !== "Stop" && (!Number.isSafeInteger(multiplier) || multiplier <= 0))) {
      setError("Enter whole, positive values for contracts and leverage.");
      return;
    }
    if (type !== "Market" && (!/^\d+(?:\.\d{1,2})?$/.test(price) || !Number.isSafeInteger(cents) || cents <= 0)) {
      setError("Enter a positive price with up to two decimal places.");
      return;
    }
    setError("");
    const fields = { market: market.symbol, qty };
    setReview({
      path: type === "Stop" ? "/triggers" : "/orders",
      body: JSON.stringify(type === "Stop" ? {
        ...fields, trigger_type: "STOP_LOSS", trigger_price: cents, position_side: buy ? "SHORT" : "LONG",
      } : {
        ...fields, side, order_type: type.toUpperCase(), leverage: multiplier, ...(type === "Limit" ? { price: cents } : {}),
      }),
      key: mutationKey(),
    });
  }

  async function submit() {
    if (!review || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const receipt = await request<Receipt>(review.path, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": review.key },
        body: review.body,
      });
      complete(type === "Stop" ? { id: receipt.id, status: "Stop scheduled", filled_qty: 0 } : receipt);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }

  const inputStyle = { color: colors.tx, paddingVertical: 8, fontSize: 22 };
  return (
    <Screen padding={16} top={12} gap={11} bottom={18}>
      <Row gap={8}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" disabled={busy} onPress={back} hitSlop={8}><ChevronLeft size={19} color={colors.tx} /></Pressable>
        <T family="heading" size={19} style={{ flex: 1 }}>{buy ? "Buy" : "Sell"} {market.pair.split("/")[0]}</T>
        <CoinIcon asset={market.pair.split("/")[0]} size={23} /><T family="mono" size={10} color={colors.mu}>{market.pair}</T>
      </Row>
      {review ? (
        <Card>
          <T weight={600}>{type} · {type === "Stop" ? (buy ? "Protect short" : "Protect long") : (buy ? "Long" : "Short")}</T>
          <T>{quantity} contracts {type !== "Market" && `@ ${price}`}</T>
          {type !== "Stop" && <T>Leverage · {leverage}×</T>}
        </Card>
      ) : (
        <>
          <Segments items={["Buy", "Sell"]} value={buy ? "Buy" : "Sell"} onChange={(value) => setSide(value === "Buy" ? "LONG" : "SHORT")} variant="ticket" />
          <Segments items={["Market", "Limit", "Stop"]} value={type} onChange={setType} />
          <Card>
            <T size={11} color={colors.mu}>QUANTITY · WHOLE CONTRACTS</T>
            <TextInput accessibilityLabel="Contracts" placeholder="0" placeholderTextColor={colors.mu} keyboardType="number-pad"
              value={quantity} onChangeText={setQuantity} style={[inputStyle, { fontSize: 36 }]} />
            <T color={colors.mu} size={12}>Available · {balance ? money(balance.available) : "—"} quote units</T>
          </Card>
          <Row gap={10}>
            {type !== "Market" && <Col style={{ flex: 1 }}>
              <T color={colors.mu}>{type === "Stop" ? "Stop price" : "Limit price"}</T>
              <TextInput accessibilityLabel={type === "Stop" ? "Stop price" : "Limit price"} style={inputStyle}
                keyboardType="decimal-pad" value={price} onChangeText={setPrice} />
            </Col>}
            {type !== "Stop" && <Col style={{ flex: 1 }}>
              <T color={colors.mu}>Leverage</T>
              <TextInput accessibilityLabel="Leverage" style={inputStyle} keyboardType="number-pad" value={leverage} onChangeText={setLeverage} />
            </Col>}
          </Row>
          {type !== "Stop" && balance && referencePrice && multiplier > 0 ? (
            <Row gap={6}>
              {[25, 50, 75, 100].map((percent) => (
                <Button key={percent} kind="ghost" style={{ flex: 1 }}
                  onPress={() => setQuantity(String(Math.floor(balance.available * multiplier * percent / (100 * referencePrice))))}>{percent}%</Button>
              ))}
            </Row>
          ) : null}
          <Card><PriceChart candles={[...(candles.data ?? [])].reverse()} height={66} compact accent={colors.up} /></Card>
          {type === "Stop" && <T color={colors.mu}>Schedules a stop loss for an existing {buy ? "short" : "long"} position.</T>}
          {type !== "Stop" && referencePrice !== undefined && <T>Estimated notional · {money(referencePrice * qty)}</T>}
        </>
      )}
      {!!error && <T color={colors.dn}>{error}</T>}
      <Button kind={kind} disabled={busy} onPress={review ? () => void submit() : prepare}>{busy ? "Submitting…" : review ? "Confirm order" : "Review order"}</Button>
      {review && <Button kind="ghost" disabled={busy} onPress={() => { setReview(undefined); setError(""); }}>Edit order</Button>}
    </Screen>
  );
}
