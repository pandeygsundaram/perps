import React, { useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { Check } from "lucide-react-native";
import { CoinIcon } from "./CoinIcon";
import { mutationKey, request } from "./api";
import { Button, Card, Col, Row, Screen, Segments, T } from "./components";
import { date, Fill, label, Market, money, Order, Position, Transaction, Trigger } from "./exchange";
import { useTheme } from "./theme";
import { useApi, useMarketRequests } from "./useApi";

export function Funding({ token, onChange, close, setup = false }: {
  token: string; onChange: () => void; close: () => void; setup?: boolean;
}) {
  const [action, setAction] = useState("Deposit");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { colors } = useTheme();
  const transfer = useRef<{ signature: string; key: string } | undefined>(undefined);
  const pending = useRef(false);
  async function submit() {
    if (pending.current) return;
    const cents = Math.round(Number(amount) * 100);
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || !Number.isSafeInteger(cents) || cents <= 0) {
      setError("Enter a positive amount with up to two decimal places.");
      return;
    }
    setError("");
    const signature = `${action}:${cents}`;
    if (transfer.current?.signature !== signature) transfer.current = { signature, key: mutationKey() };
    pending.current = true;
    setBusy(true);
    try {
      await request(action === "Deposit" ? "/balance/onramp" : "/balance/offramp", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": transfer.current.key },
        body: JSON.stringify({ amount: cents }),
      });
      onChange();
      close();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Screen bottom={24}>
      <Col gap={8} style={{ alignItems: setup ? "center" : "flex-start", paddingVertical: setup ? 14 : 0 }}>
        {setup && <Row style={{ width: 62, height: 62, borderRadius: 31, justifyContent: "center", backgroundColor: colors.buy }}>
          <Check color={colors.buyt} size={30} />
        </Row>}
        <T family="heading" size={29}>{setup ? "You are all set" : "Fund your account"}</T>
        <T size={12} color={colors.mu}>Add or withdraw simulated quote balance.</T>
      </Col>
      <Segments items={["Deposit", "Withdraw"]} value={action} onChange={setAction} />
      <Card>
        <T size={12} color={colors.mu}>AMOUNT</T>
        <TextInput accessibilityLabel="Amount in quote units" value={amount} onChangeText={setAmount}
          keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor={colors.mu}
          style={{ color: colors.tx, fontSize: 32, paddingVertical: 10 }} />
      </Card>
      {!!error && <T color={colors.dn}>{error}</T>}
      <Button disabled={busy} onPress={() => void submit()}>{busy ? "Submitting…" : action}</Button>
      <Button disabled={busy} kind="ghost" onPress={close}>{setup ? "Skip for now" : "Back to wallet"}</Button>
    </Screen>
  );
}

export function Positions({ token, revision, open, markets }: {
  token: string; revision: number; markets: Market[]; open: (market: Market) => void;
}) {
  return <Col gap={8}>{markets.map((market) => <PositionRow key={market.symbol} {...{ market, token, revision, open }} />)}</Col>;
}
function PositionRow({ market, token, revision, open }: {
  market: Market; token: string; revision: number; open: (market: Market) => void;
}) {
  const result = useApi<Position | null>(`/positions/open/${market.symbol}`, token, revision);
  return (
    <Card>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${market.pair}`} onPress={() => open(market)}>
        <Row gap={10}>
          <CoinIcon asset={market.pair.split("/")[0]} />
          <Col gap={2} style={{ flex: 1 }}>
            <T size={13} weight={600}>{market.name} · {market.pair}</T>
            <T size={11}>{result.error || (result.data === undefined ? "Loading position…" : result.data === null ? "No open position" :
              `${result.data.qty > 0 ? "Long" : "Short"} · ${Math.abs(result.data.qty)} contracts · Entry ${money(result.data.entry_price)}`)}</T>
          </Col>
        </Row>
      </Pressable>
    </Card>
  );
}

export function Transactions({ token, revision, back }: { token: string; revision: number; back: () => void }) {
  const { colors } = useTheme();
  const { data, error } = useApi<Transaction[]>("/balance/transactions", token, revision);
  const [filter, setFilter] = useState("All");
  const items = data?.filter((item) => filter === "All" || (filter === "Deposits" ? item.type === "Onramp" :
    filter === "Withdrawals" ? item.type === "Offramp" : !["Onramp", "Offramp"].includes(item.type)));
  return (
    <Screen bottom={24}>
      <Button kind="ghost" onPress={back}>‹ Wallet</Button>
      <T family="heading" size={30}>Transactions</T>
      <Segments items={["All", "Deposits", "Withdrawals", "Trading"]} value={filter} onChange={setFilter} />
      {items?.map((item) => (
        <Row key={item.id} gap={8} style={{ justifyContent: "space-between", paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.ln }}>
          <Col gap={4} style={{ flex: 1 }}>
            <T weight={600}>{item.type === "Onramp" ? "Deposit" : item.type === "Offramp" ? "Withdrawal" : label(item.type)} {item.market ?? ""}</T>
            <T size={11} color={colors.mu}>{date(item.created_at)}</T>
          </Col>
          <T family="mono" color={item.amount >= 0 ? colors.up : colors.tx}>{item.amount > 0 ? "+" : ""}{money(item.amount)}</T>
        </Row>
      ))}
      {!items?.length && <T color={colors.mu}>{error || (items ? "No matching transactions." : "Loading transactions…")}</T>}
    </Screen>
  );
}

export function Orders({ markets, token, revision, onChange, footer, initialOrder, initialTab = "Open", clearOrder }: {
  markets: Market[]; token: string; revision: number; onChange: () => void; footer: React.ReactNode; initialOrder?: string; initialTab?: string; clearOrder: () => void;
}) {
  const { colors } = useTheme();
  const [tab, setTab] = useState(initialTab);
  const [filter, setFilter] = useState("All");
  const [selected, setSelected] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sources = useMarketRequests<Order[]>("/orders", markets, token, revision);
  const fills = useApi<Fill[]>("/fills", token, revision);
  const orders = sources.flatMap((source) => source.data ?? []).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const isOpen = (order: Order) => ["Open", "PartiallyFilled"].includes(order.status);
  const active = selected ?? initialOrder;
  const detail = orders.find(({ id }) => id === active);
  const visible = orders.filter((order) => isOpen(order) === (tab === "Open") && (filter === "All" || order.type === filter));

  async function cancel(order: Order) {
    setBusy(true);
    setError("");
    try {
      await request(`/orders/${encodeURIComponent(order.id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
      onChange();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function renderFill(fill: Fill) {
    return (
      <Row key={fill.id} style={{ justifyContent: "space-between", paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.ln }}>
        <Col gap={4}><T weight={600}>{fill.market}</T><T size={11} color={colors.mu}>{date(fill.created_at)}</T></Col>
        <T family="mono">{fill.qty} @ {money(fill.price)}</T>
      </Row>
    );
  }
  return (
    <Screen footer={active ? undefined : footer} bottom={20}>
      {active && <Button kind="ghost" onPress={() => { setSelected(undefined); clearOrder(); }}>‹ Orders</Button>}
      <T family="heading" size={30}>{active ? "Order details" : "Orders"}</T>
      {!!error && <T color={colors.dn}>{error}</T>}
      {active ? detail ? (
        <>
          <Card>
            <T weight={600}>{detail.market} · {detail.side} · {detail.type}</T>
            <T color={colors.pr}>{label(detail.status)}</T>
            <T family="heading" size={27}>{detail.filled_qty} / {detail.qty} contracts</T>
            {detail.price > 0 && <T>Limit price · {money(detail.price)}</T>}
            <T color={colors.mu}>{date(detail.created_at)}</T>
          </Card>
          <T weight={600}>Fills</T>
          {fills.data?.filter((fill) => [fill.maker_order_id, fill.taker_order_id].includes(detail.id)).map(renderFill)}
          {fills.error && <T color={colors.dn}>{fills.error}</T>}
          {isOpen(detail) && <Button disabled={busy} kind="sell" onPress={() => void cancel(detail)}>Cancel order</Button>}
        </>
      ) : <T>{sources.find((source) => source.error)?.error || (sources.every((source) => source.data) ? "Order history may take a moment to update." : "Loading order…")}</T> : (
        <>
          <Segments items={["Open", "History", "Fills", "Stops"]} value={tab} onChange={(next) => { setTab(next); setFilter("All"); }} variant="ticket" />
          {tab === "Stops" ? <Stops markets={markets} token={token} revision={revision} onChange={onChange} /> : tab === "Fills" ? (
            fills.data?.length ? fills.data.map(renderFill) : <T>{fills.error || (fills.data ? "No fills yet." : "Loading fills…")}</T>
          ) : (
            <>
              <Segments items={["All", "Market", "Limit"]} value={filter} onChange={setFilter} />
              {visible.map((order) => (
                <Card key={order.id}>
                  <Pressable accessibilityRole="button" onPress={() => setSelected(order.id)}>
                    <Col gap={8}>
                      <T weight={600}>{order.market} · {order.side}</T>
                      <T size={12} color={colors.mu}>{order.type} · {label(order.status)} · {date(order.created_at)}</T>
                      <T family="mono">{order.filled_qty} / {order.qty} contracts {order.price > 0 ? `@ ${money(order.price)}` : ""}</T>
                      <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.sf2 }}>
                        <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.pr, width: `${Math.min(100, order.filled_qty / Math.max(1, order.qty) * 100)}%` }} />
                      </View>
                    </Col>
                  </Pressable>
                  {isOpen(order) && <Button disabled={busy} kind="ghost" onPress={() => void cancel(order)}>Cancel</Button>}
                </Card>
              ))}
              {sources.filter((source) => source.error).map((source, index) => <T key={index} color={colors.dn}>{source.error}</T>)}
              {!visible.length && <T>{sources.some((source) => !source.data && !source.error) ? "Loading orders…" : "No matching orders."}</T>}
            </>
          )}
        </>
      )}
      <Button disabled={busy} kind="ghost" onPress={onChange}>Refresh</Button>
    </Screen>
  );
}

function Stops({ markets, token, revision, onChange }: { markets: Market[]; token: string; revision: number; onChange: () => void }) {
  const { colors } = useTheme();
  const sources = useMarketRequests<Trigger[]>("/triggers", markets, token, revision);
  const triggers = sources.flatMap((source) => source.data ?? []);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function cancel(id: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await request(`/triggers/${encodeURIComponent(id)}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${token}` },
      });
      onChange();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Col gap={12}>
      {!!error && <T color={colors.dn}>{error}</T>}
      {sources.map((source, index) => source.error && <T key={markets[index].symbol} color={colors.dn}>{markets[index].pair} · {source.error}</T>)}
      {triggers.map(({ id, input }) => (
        <Card key={id}>
          <T weight={600}>{input.market} · {input.trigger_type === "STOP_LOSS" ? "Stop loss" : "Take profit"}</T>
          <T>{input.position_side} · {input.qty} contracts @ {money(input.trigger_price)}</T>
          <Button kind="ghost" disabled={busy} onPress={() => void cancel(id)}>Cancel trigger</Button>
        </Card>
      ))}
      {!triggers.length && <T>{sources.every((source) => source.data) ? "No active triggers." : "Trigger status unavailable until all markets respond."}</T>}
    </Col>
  );
}
