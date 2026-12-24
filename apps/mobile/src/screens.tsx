import React, { useState } from "react";
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  TextInput,
  View,
} from "react-native";
import {
  Artwork,
  Button,
  Card,
  Chart,
  Chip,
  Col,
  fonts,
  Heading,
  IconButton,
  InfoLine,
  Row,
  s,
  Screen,
  Segments,
  T,
  TabBar,
} from "./components";
import {
  initialOrders,
  money,
  Order,
  OrderType,
  percent,
  Route,
  Side,
  Stock,
  stocks,
} from "./data";
import { request } from "./api";
import { tint, useTheme } from "./theme";

export type ScreenProps = {
  navigate: (route: Route) => void;
  replayOnboarding: () => void;
  openAuth: (register: boolean) => void;
  register: boolean;
  signedIn: (token: string) => void;
  availableBalance: number | null;
  back: () => void;
  stock: Stock;
  selectStock: (stock: Stock) => void;
  side: Side;
  trade: (side: Side) => void;
  orders: Order[];
  submit: (quantity: number, type: OrderType, price: number) => void;
  lastOrder: Order | null;
  cancel: (id: string) => void;
  watchlist: string[];
  toggleWatchlist: (symbol: string) => void;
};
const footer = (route: Route, props: ScreenProps) => (
  <TabBar active={route} navigate={props.navigate} />
);
const notify = (title: string, body: string) =>
  Platform.OS === "web"
    ? window.alert(`${title}\n\n${body}`)
    : Alert.alert(title, body);

export function Welcome(p: ScreenProps) {
  const { colors: c } = useTheme();
  return (
    <Screen
      padding={28}
      top={32}
      bottom={32}
      contentStyle={{ justifyContent: "space-between", gap: 20 }}
    >
      <Row gap={10}>
        <Artwork screen="Welcome screen" />
        <T
          family="heading"
          size={22}
          weight={500}
          style={{ letterSpacing: -0.44 }}
        >
          Nova
        </T>
      </Row>
      <Artwork screen="Welcome screen" index={1} width="100%" height={290} />
      <Col gap={14}>
        <T
          family="heading"
          size={46}
          weight={500}
          style={{ lineHeight: 46, letterSpacing: -1.61 }}
        >
          {"Markets,\nin focus."}
        </T>
        <T size={16} color={c.mu} style={{ lineHeight: 24 }}>
          Explore perpetual futures and manage your account with Nova.
        </T>
      </Col>
      <Col gap={12}>
        <Button onPress={() => p.openAuth(true)}>Create account</Button>
        <Button kind="ghost" onPress={() => p.openAuth(false)}>
          Sign in
        </Button>
        <Button kind="ghost" onPress={p.replayOnboarding}>Replay onboarding</Button>
        <T size={11} color={c.mu} style={{ textAlign: "center", marginTop: 4 }}>
          Investing involves risk, including the loss of capital.
        </T>
      </Col>
    </Screen>
  );
}
export function SignIn(p: ScreenProps) {
  const { colors: c } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function enter() {
    if (busy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || password.length < 8) {
      setError("Enter a valid email and a password of at least 8 characters.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const { token } = await request<{ token: string }>(
        p.register ? "/signup" : "/login",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: email.trim(), password, ...(p.register ? { name: email.trim().split("@")[0] } : {}) }),
        },
      );
      if (!token) throw new Error("The server did not return a session.");
      p.signedIn(token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to connect to Nova.");
    } finally {
      setBusy(false);
    }
  }
  const inputStyle = {
    height: 54,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: c.ln,
    backgroundColor: c.sf,
    color: c.tx,
    paddingHorizontal: 16,
    fontFamily: fonts.inter[0],
    fontSize: 16,
  };
  return (
    <Screen gap={28} bottom={32}>
      <IconButton label="Back" screen="Sign in screen" onPress={p.back} />
      <Col gap={10}>
        <T
          family="heading"
          size={36}
          weight={500}
          style={{ lineHeight: 37.8, letterSpacing: -1.08 }}
        >
          {p.register ? "Create account" : "Welcome back"}
        </T>
        <T size={16} color={c.mu} style={{ lineHeight: 24 }}>
          {p.register ? "Set up your Nova account." : "Sign in to see your account and the markets."}
        </T>
      </Col>
      <Col gap={18}>
        <Col gap={8}>
          <T size={13} color={c.mu}>
            Email
          </T>
          <TextInput
            accessibilityLabel="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
            placeholder="you@example.com"
            placeholderTextColor={c.mu}
            style={inputStyle}
          />
        </Col>
        <Col gap={8}>
          <T size={13} color={c.mu}>
            Password
          </T>
          <TextInput
            accessibilityLabel="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete={p.register ? "new-password" : "current-password"}
            placeholder="Enter your password"
            placeholderTextColor={c.mu}
            style={inputStyle}
            onSubmitEditing={enter}
          />
        </Col>
        {!!error && (
          <T size={12} color={c.dn}>
            {error}
          </T>
        )}
      </Col>
      <Button onPress={enter}>
        {busy ? "Connecting…" : p.register ? "Create account" : "Sign in"}
      </Button>
      <Button kind="ghost" onPress={() => {
        if (busy) return;
        setError("");
        p.openAuth(!p.register);
      }}>
        {p.register ? "Already have an account? Sign in" : "New to Nova? Create account"}
      </Button>
    </Screen>
  );
}
function StockRow({
  stock,
  onPress,
  holding = false,
  last = false,
}: {
  stock: Stock;
  onPress: () => void;
  holding?: boolean;
  last?: boolean;
}) {
  const { colors: c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${stock.symbol}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: holding ? 12 : 10,
        borderBottomWidth: last ? 0 : 1,
        borderColor: c.ln,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 12,
          backgroundColor: c.sf2,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <T family="mono" size={11} weight={500}>
          {stock.symbol}
        </T>
      </View>
      <Col style={s.flex}>
        <T weight={500}>{stock.name}</T>
        <T family={holding ? "mono" : "inter"} size={12} color={c.mu}>
          {holding ? `${stock.shares} shares` : stock.sector}
        </T>
      </Col>
      <Col style={{ alignItems: "flex-end" }}>
        <T family="mono" weight={500}>
          {money(stock.price * (holding ? stock.shares : 1))}
        </T>
        {holding ? (
          <T family="mono" size={12} color={stock.gain >= 0 ? c.up : c.dn}>
            {stock.gain >= 0 ? "+" : "−"}
            {Math.abs(stock.gain).toFixed(1)}%
          </T>
        ) : (
          <Chip value={stock.change} />
        )}
      </Col>
    </Pressable>
  );
}
export function Home(p: ScreenProps) {
  const { colors: c } = useTheme();
  return (
    <Screen footer={footer("Home", p)}>
      <Row style={s.spread}>
        <Col>
          <T size={13} color={c.mu}>
            Good evening
          </T>
          <T
            family="heading"
            size={22}
            weight={500}
            style={{ letterSpacing: -0.44 }}
          >
            Aarav
          </T>
        </Col>
        <IconButton
          label="Notifications"
          screen="Home dashboard"
          onPress={() =>
            notify(
              "Notifications",
              "You’re all caught up. Price alerts will appear here.",
            )
          }
        />
      </Row>
      <Col gap={8}>
        <T size={13} color={c.mu}>
          Available balance
        </T>
        <T
          family="mono"
          size={40}
          weight={500}
          color={c.hi}
          style={{ lineHeight: 40, letterSpacing: -1.2 }}
        >
          {p.availableBalance === null ? "—" : money(p.availableBalance)}
        </T>
      </Col>
      <T size={12} color={c.mu}>Demo market activity and trading</T>
      <Chart />
      <Row gap={12}>
        <Button kind="buy" style={s.flex} onPress={() => p.trade("Buy")}>
          Buy
        </Button>
        <Button kind="sell" style={s.flex} onPress={() => p.trade("Sell")}>
          Sell
        </Button>
      </Row>
      <Col style={{ marginTop: 4 }}>
        <Row style={[s.spread, { alignItems: "baseline", paddingBottom: 4 }]}>
          <T family="heading" size={17} weight={500}>
            Top movers
          </T>
          <Pressable
            accessibilityRole="button"
            onPress={() => p.navigate("Markets")}
          >
            <T size={13} color={c.mu}>
              See all
            </T>
          </Pressable>
        </Row>
        {[stocks[1], stocks[2], stocks[6]].map((stock, i) => (
          <StockRow
            key={stock.symbol}
            stock={stock}
            last={i === 2}
            onPress={() => p.selectStock(stock)}
          />
        ))}
      </Col>
    </Screen>
  );
}
export function Markets(p: ScreenProps) {
  const { colors: c } = useTheme();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("Watchlist");
  const candidates =
    category === "Crypto" || category === "ETFs"
      ? []
      : category === "Watchlist"
        ? stocks.filter((stock) => p.watchlist.includes(stock.symbol))
        : stocks;
  const visible = candidates.filter((stock) =>
    `${stock.name} ${stock.symbol}`.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <Screen footer={footer("Markets", p)}>
      <Heading>Markets</Heading>
      <Row
        gap={10}
        style={{
          height: 48,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: c.ln,
          backgroundColor: c.sf,
          paddingHorizontal: 14,
        }}
      >
        <Artwork screen="Markets watchlist" color={c.mu} />
        <TextInput
          accessibilityLabel="Search markets"
          value={query}
          onChangeText={setQuery}
          placeholder="Search stocks, ETFs, crypto"
          placeholderTextColor={c.mu}
          autoCapitalize="none"
          style={{
            flex: 1,
            fontFamily: fonts.inter[0],
            fontSize: 14,
            color: c.tx,
            padding: 0,
          }}
        />
      </Row>
      <Segments
        items={["Watchlist", "Stocks", "ETFs", "Crypto"]}
        value={category}
        bordered
        onChange={setCategory}
      />
      <Col>
        {visible.map((stock, i) => (
          <Pressable
            key={stock.symbol}
            accessibilityRole="button"
            accessibilityLabel={`Open ${stock.symbol}`}
            onPress={() => p.selectStock(stock)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              paddingVertical: 11,
              borderBottomWidth: i === visible.length - 1 ? 0 : 1,
              borderColor: c.ln,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Col style={s.flex}>
              <T family="mono" weight={500}>
                {stock.symbol}
              </T>
              <T size={12} color={c.mu}>
                {stock.name}
              </T>
            </Col>
            <Artwork
              screen="Markets watchlist"
              index={stocks.indexOf(stock) + 1}
            />
            <Col style={{ minWidth: 84, alignItems: "flex-end", height: 39.2 }}>
              <T family="mono" weight={500}>
                {money(stock.price)}
              </T>
              <Chip value={stock.change} />
            </Col>
          </Pressable>
        ))}
        {!visible.length && (
          <T color={c.mu} style={{ paddingVertical: 28, textAlign: "center" }}>
            {category === "ETFs" || category === "Crypto"
              ? `No ${category} in this sample watchlist.`
              : "No matching markets."}
          </T>
        )}
      </Col>
    </Screen>
  );
}
export function Detail(p: ScreenProps) {
  const { colors: c } = useTheme();
  const stock = p.stock;
  const [watchTouched, setWatchTouched] = useState(false);
  const stats = [
    ["Open", "180.16"],
    ["High", "183.02"],
    ["Low", "179.84"],
    ["Volume", "48.2M"],
    ["Mkt cap", "2.84T"],
    ["P/E", "29.4"],
  ];
  const footerNode = (
    <Row
      gap={12}
      style={{
        paddingTop: 14,
        paddingHorizontal: 24,
        paddingBottom: 28,
        borderTopWidth: 1,
        borderColor: c.ln,
      }}
    >
      <Button kind="buy" style={s.flex} onPress={() => p.trade("Buy")}>
        Buy
      </Button>
      <Button kind="sell" style={s.flex} onPress={() => p.trade("Sell")}>
        Sell
      </Button>
    </Row>
  );
  return (
    <Screen footer={footerNode}>
      <Row style={s.spread}>
        <IconButton label="Back" screen="Stock detail" onPress={p.back} />
        <Col>
          <T
            family="mono"
            size={16}
            weight={600}
            style={{ textAlign: "center" }}
          >
            {stock.symbol}
          </T>
          <T size={12} color={c.mu} style={{ textAlign: "center" }}>
            {stock.name}
          </T>
        </Col>
        <IconButton
          label="Add to watchlist"
          screen="Stock detail"
          index={1}
          active={watchTouched && p.watchlist.includes(stock.symbol)}
          onPress={() => {
            setWatchTouched(true);
            p.toggleWatchlist(stock.symbol);
          }}
        />
      </Row>
      <Col gap={8}>
        <T
          family="mono"
          size={42}
          weight={500}
          style={{ lineHeight: 42, letterSpacing: -1.26 }}
        >
          {money(stock.price)}
        </T>
        <T family="mono" weight={500} color={stock.change >= 0 ? c.up : c.dn}>
          {stock.change >= 0 ? "▲" : "▼"} {stock.change >= 0 ? "+" : "−"}
          {money(
            stock.symbol === "AAPL"
              ? 2.24
              : (stock.price * Math.abs(stock.change)) / (100 + stock.change),
          )}{" "}
          ({percent(stock.change)}) today
        </T>
      </Col>
      <Chart detail />
      <Row gap={10} style={{ flexWrap: "wrap", alignItems: "stretch" }}>
        {stats.map(([label, value]) => (
          <View
            key={label}
            style={{
              width: "31.38%",
              flexGrow: 1,
              paddingVertical: 12,
              paddingHorizontal: 14,
              borderRadius: 14,
              backgroundColor: c.sf,
              borderWidth: 1,
              borderColor: c.ln,
            }}
          >
            <T size={12} color={c.mu}>
              {label}
            </T>
            <T
              family="mono"
              size={15}
              weight={500}
              style={{ marginTop: 2, lineHeight: 19 }}
            >
              {stock.symbol === "AAPL" ||
              ["Volume", "Mkt cap", "P/E"].includes(label)
                ? value
                : (
                    stock.price *
                    (label === "Open"
                      ? 0.988
                      : label === "High"
                        ? 1.004
                        : 0.986)
                  ).toFixed(2)}
            </T>
          </View>
        ))}
      </Row>
      <Card style={{ paddingVertical: 14, borderRadius: 16 }}>
        <Row style={s.spread}>
          <Col>
            <T size={12} color={c.mu}>
              Your position
            </T>
            <T family="mono" size={15} weight={500} style={{ marginTop: 2 }}>
              {stock.shares} shares
            </T>
          </Col>
          <Col>
            <T family="mono" size={15} weight={500} style={s.right}>
              {money(stock.shares * stock.price)}
            </T>
            <T
              family="mono"
              size={12}
              color={stock.gain >= 0 ? c.up : c.dn}
              style={{ marginTop: 2, textAlign: "right" }}
            >
              {stock.gain >= 0 ? "▲ +" : "▼ −"}
              {Math.abs(stock.gain).toFixed(1)}% all time
            </T>
          </Col>
        </Row>
      </Card>
    </Screen>
  );
}
export function Ticket(p: ScreenProps) {
  const { colors: c } = useTheme();
  const [quantity, setQuantity] = useState(10);
  const [type, setType] = useState("Market");
  const [allocation, setAllocation] = useState("75%");
  const [price, setPrice] = useState(p.stock.price.toFixed(2));
  const [review, setReview] = useState(false);
  const unitPrice = type === "Market" ? p.stock.price : Number(price);
  const total = quantity * unitPrice;
  const maximum =
    p.side === "Buy" ? Math.floor(5320 / unitPrice) : p.stock.shares;
  const valid =
    quantity > 0 &&
    Number.isFinite(unitPrice) &&
    unitPrice > 0 &&
    quantity <= maximum;
  const label = p.side === "Buy" ? "buy" : "sell";
  return (
    <Screen
      gap={20}
      footer={
        <View
          style={{ paddingTop: 14, paddingHorizontal: 24, paddingBottom: 28 }}
        >
          <Button
            large
            kind={label}
            disabled={!valid}
            onPress={() => setReview(true)}
          >
            Review order
          </Button>
        </View>
      }
    >
      <Row style={s.spread}>
        <IconButton label="Close" screen="Order ticket" onPress={p.back} />
        <T family="heading" size={18} weight={500}>
          {p.side}{" "}
          <T family="mono" size={18} weight={500}>
            {p.stock.symbol}
          </T>
        </T>
        <View style={{ width: 44 }} />
      </Row>
      <Segments
        items={["Market", "Limit", "Stop"]}
        value={type}
        onChange={setType}
        variant="ticket"
      />
      <Col gap={8} style={{ alignItems: "center", paddingVertical: 12 }}>
        <T size={13} color={c.mu}>
          Quantity
        </T>
        <Row gap={28}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Decrease"
            onPress={() => {
              setAllocation("");
              setQuantity(Math.max(1, quantity - 1));
            }}
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              borderWidth: 1,
              borderColor: c.ln,
              backgroundColor: c.sf,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Artwork screen="Order ticket" index={1} />
          </Pressable>
          <T
            family="mono"
            size={64}
            weight={500}
            style={{
              minWidth: 96,
              textAlign: "center",
              lineHeight: 64,
              letterSpacing: -2.56,
            }}
          >
            {quantity}
          </T>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Increase"
            onPress={() => {
              setAllocation("");
              setQuantity(quantity + 1);
            }}
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              borderWidth: 1,
              borderColor: c.ln,
              backgroundColor: c.sf,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Artwork screen="Order ticket" index={2} />
          </Pressable>
        </Row>
        <T family="mono" size={13} color={c.mu}>
          shares at {type.toLowerCase()} price
        </T>
      </Col>
      <Row gap={8}>
        {["25%", "50%", "75%", "Max"].map((value, i) => (
          <Pressable
            key={value}
            accessibilityRole="button"
            accessibilityLabel={value}
            accessibilityState={{ selected: value === allocation }}
            onPress={() => {
              setAllocation(value);
              setQuantity(Math.max(1, Math.floor((maximum * (i + 1)) / 4)));
            }}
            style={{
              flex: 1,
              alignItems: "center",
              paddingVertical: 10,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: allocation === value ? c.pr : c.ln,
            }}
          >
            <T
              family="mono"
              size={13}
              weight={500}
              color={allocation === value ? c.pr : c.tx}
              style={{ lineHeight: 17 }}
            >
              {value}
            </T>
          </Pressable>
        ))}
      </Row>
      {type !== "Market" && (
        <Col gap={8}>
          <T size={13} color={c.mu}>
            {type} price
          </T>
          <TextInput
            accessibilityLabel={`${type} price`}
            keyboardType="decimal-pad"
            value={price}
            onChangeText={setPrice}
            style={{
              height: 50,
              paddingHorizontal: 16,
              color: c.tx,
              backgroundColor: c.sf,
              borderWidth: 1,
              borderColor: c.ln,
              borderRadius: 14,
              fontFamily: fonts.mono[1],
              fontSize: 16,
            }}
          />
        </Col>
      )}
      <Card style={{ paddingVertical: 4 }}>
        <InfoLine label="Market price" value={money(p.stock.price)} />
        <InfoLine label="Fees" value="$0.00" />
        <InfoLine
          label={p.side === "Buy" ? "Buying power" : "Available shares"}
          value={p.side === "Buy" ? "$5,320.00" : String(p.stock.shares)}
        />
        <InfoLine label="Estimated total" value={money(total || 0)} bold last />
      </Card>
      {!valid && (
        <T size={12} color={c.dn}>
          {unitPrice <= 0 || !Number.isFinite(unitPrice)
            ? "Enter a valid price."
            : p.side === "Buy"
              ? "Quantity exceeds available buying power."
              : "Quantity exceeds your available shares."}
        </T>
      )}
      <Modal
        visible={review}
        animationType="slide"
        transparent
        onRequestClose={() => setReview(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "rgba(0,0,0,.6)",
            justifyContent: "flex-end",
          }}
        >
          <Card
            style={{
              padding: 24,
              gap: 16,
              borderBottomLeftRadius: 0,
              borderBottomRightRadius: 0,
            }}
          >
            <Heading size={26}>Review order</Heading>
            <T color={c.mu}>Local preview · No real trade will be sent.</T>
            <InfoLine
              label="Order"
              value={`${p.side} ${quantity} ${p.stock.symbol}`}
            />
            <InfoLine label="Type" value={type} />
            <InfoLine label="Estimated total" value={money(total)} bold last />
            <Button
              large
              kind={label}
              onPress={() => {
                setReview(false);
                p.submit(quantity, type as OrderType, unitPrice);
              }}
            >
              Confirm {p.side.toLowerCase()}
            </Button>
            <Button kind="ghost" onPress={() => setReview(false)}>
              Back
            </Button>
          </Card>
        </View>
      </Modal>
    </Screen>
  );
}
export function Placed(p: ScreenProps) {
  const { colors: c } = useTheme();
  const order = p.lastOrder;
  if (!order) return <Home {...p} />;
  const executed = order.status === "EXECUTED";
  return (
    <Screen top={64} bottom={32} gap={0}>
      <Col gap={20} style={{ alignItems: "center" }}>
        <Artwork screen="Order confirmation" />
        <Col gap={8}>
          <T
            family="heading"
            size={34}
            weight={500}
            style={{
              lineHeight: 35.7,
              letterSpacing: -1.02,
              textAlign: "center",
            }}
          >
            Order placed
          </T>
          <T
            size={16}
            color={c.mu}
            style={{ lineHeight: 24, textAlign: "center" }}
          >
            Your {order.type.toLowerCase()} order for {order.quantity} shares of{" "}
            {order.symbol} has been {executed ? "executed" : "placed"}.
          </T>
        </Col>
      </Col>
      <Card style={{ marginTop: 36, paddingVertical: 6 }}>
        <InfoLine
          label="Status"
          value={executed ? "● Executed" : "● Open"}
          color={executed ? c.up : c.pr}
        />
        <InfoLine
          label="Order"
          value={`${order.side} ${order.quantity} ${order.symbol}`}
        />
        <InfoLine
          label={executed ? "Avg. price" : "Order price"}
          value={money(order.price)}
        />
        <InfoLine label="Fees" value="$0.00" />
        <InfoLine
          label="Total"
          value={money(order.quantity * order.price)}
          bold
          last
        />
      </Card>
      <Col gap={12} style={{ marginTop: "auto", paddingTop: 24 }}>
        <Button large onPress={() => p.navigate("Orders")}>
          View order
        </Button>
        <Button large kind="ghost" onPress={() => p.navigate("Home")}>
          Done
        </Button>
      </Col>
    </Screen>
  );
}
export function Portfolio(p: ScreenProps) {
  const { colors: c, mode } = useTheme();
  const holdings: Stock[] = [
    { ...stocks[0] },
    { ...stocks[1], gain: 31.2 },
    { ...stocks[2], shares: 15, gain: -4.9 },
    { ...stocks[3], gain: 12.4 },
    {
      symbol: "JPM",
      name: "JPMorgan Chase",
      sector: "Finance",
      shares: 20,
      price: 162.2,
      change: 0.8,
      gain: 5.1,
    },
  ];
  const colors = [c.pr, c.ac, mode === "dark" ? "#601945" : "#EFA9D3", c.sf2];
  return (
    <Screen gap={18} footer={footer("Portfolio", p)}>
      <Heading>Portfolio</Heading>
      <Row style={[s.spread, { alignItems: "flex-end" }]}>
        <Col gap={6}>
          <T size={13} color={c.mu}>
            Total value
          </T>
          <T
            family="mono"
            size={34}
            weight={500}
            color={c.hi}
            style={{ lineHeight: 34, letterSpacing: -1.02 }}
          >
            $24,860.42
          </T>
        </Col>
        <Col style={{ alignItems: "flex-end" }}>
          <T size={12} color={c.mu}>
            Total return
          </T>
          <T family="mono" size={15} weight={500} color={c.up}>
            ▲ +$3,912.60
          </T>
          <T family="mono" size={12} color={c.up}>
            +18.7%
          </T>
        </Col>
      </Row>
      <Col gap={10}>
        <Row
          gap={3}
          style={{ height: 12, borderRadius: 99, overflow: "hidden" }}
        >
          {[46, 22, 14, 18].map((value, i) => (
            <View
              key={i}
              style={{ flex: value, height: 12, backgroundColor: colors[i] }}
            />
          ))}
        </Row>
        <Row gap={14} style={{ flexWrap: "wrap" }}>
          {["Tech 46%", "Finance 22%", "Energy 14%", "Other 18%"].map(
            (label, i) => (
              <Row key={label} gap={6}>
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 2,
                    backgroundColor: colors[i],
                  }}
                />
                <T size={12} color={c.mu}>
                  {label}
                </T>
              </Row>
            ),
          )}
        </Row>
      </Col>
      <Col>
        <Row style={[s.spread, { alignItems: "baseline", paddingBottom: 2 }]}>
          <T family="heading" size={17} weight={500}>
            Holdings
          </T>
          <T size={13} color={c.mu}>
            Value · Return
          </T>
        </Row>
        {holdings.map((stock, i) => (
          <StockRow
            key={stock.symbol}
            stock={stock}
            holding
            last={i === holdings.length - 1}
            onPress={() => p.selectStock(stock)}
          />
        ))}
      </Col>
    </Screen>
  );
}
export function Orders(p: ScreenProps) {
  const { colors: c } = useTheme();
  const open = p.orders.filter((order) => order.status === "OPEN").length;
  // The reference shows the complete history on first entry; selecting a chip filters it.
  const [filter, setFilter] = useState("All");
  const [selected, setSelected] = useState<Order | null>(null);
  const items = [`Open · ${open}`, "Executed", "Cancelled"];
  const visible = p.orders.filter(
    (order) =>
      filter === "All" ||
      order.status ===
        (filter.startsWith("Open") ? "OPEN" : filter.toUpperCase()),
  );
  return (
    <Screen gap={14} footer={footer("Orders", p)}>
      <Heading>Orders</Heading>
      <Segments
        items={items}
        value={
          filter === "All"
            ? items[0]
            : filter.startsWith("Open")
              ? items[0]
              : filter
        }
        onChange={setFilter}
      />
      {["Today", "Yesterday"].map((day) => (
        <React.Fragment key={day}>
          {visible.some((order) => order.day === day) && (
            <T
              family="mono"
              size={12}
              weight={500}
              color={c.mu}
              style={{ letterSpacing: 1.44, paddingTop: 6, lineHeight: 15 }}
            >
              {day.toUpperCase()}
            </T>
          )}
          {visible
            .filter((order) => order.day === day)
            .map((order) => (
              <Pressable
                key={order.id}
                accessibilityRole="button"
                accessibilityLabel={`${order.side} ${order.quantity} ${order.symbol}, ${order.status}`}
                onPress={() => setSelected(order)}
              >
                <Card style={{ padding: 14, borderRadius: 16 }}>
                  <Row gap={12}>
                    <View
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 12,
                        backgroundColor: tint(
                          order.side === "Buy" ? c.up : c.dn,
                        ),
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <T
                        family="mono"
                        size={12}
                        weight={600}
                        color={order.side === "Buy" ? c.up : c.dn}
                      >
                        {order.side.toUpperCase()}
                      </T>
                    </View>
                    <Col style={s.flex}>
                      <T family="mono" weight={500}>
                        {order.symbol} · {order.quantity} shares
                      </T>
                      <T size={12} color={c.mu}>
                        {order.type}
                        {order.type === "Market"
                          ? ""
                          : ` ${money(order.price)}`}{" "}
                        · {order.time}
                      </T>
                    </Col>
                    <Col
                      style={{
                        alignItems: "flex-end",
                        height: order.status === "EXECUTED" ? 39.2 : undefined,
                      }}
                    >
                      {order.status === "EXECUTED" && (
                        <T family="mono" weight={500}>
                          {money(order.price * order.quantity)}
                        </T>
                      )}
                      <View
                        style={{
                          paddingVertical: 3,
                          paddingHorizontal: 8,
                          borderRadius: 99,
                          borderWidth: 1,
                          borderColor: order.status === "OPEN" ? c.pr : c.ln,
                        }}
                      >
                        <T
                          family="mono"
                          size={11}
                          weight={500}
                          color={order.status === "OPEN" ? c.pr : c.mu}
                          style={{ lineHeight: 14 }}
                        >
                          {order.status}
                        </T>
                      </View>
                    </Col>
                  </Row>
                </Card>
              </Pressable>
            ))}
        </React.Fragment>
      ))}
      {!visible.length && (
        <T color={c.mu} style={{ textAlign: "center", paddingVertical: 24 }}>
          No orders in this category.
        </T>
      )}
      {filter !== "All" && (
        <Pressable accessibilityRole="button" onPress={() => setFilter("All")}>
          <T size={13} color={c.pr}>
            Show all orders
          </T>
        </Pressable>
      )}
      <Modal
        visible={!!selected}
        transparent
        animationType="slide"
        onRequestClose={() => setSelected(null)}
      >
        <View
          style={{
            flex: 1,
            justifyContent: "flex-end",
            backgroundColor: "rgba(0,0,0,.6)",
          }}
        >
          {selected && (
            <Card style={{ padding: 24, gap: 16 }}>
              <Heading size={26}>Order details</Heading>
              <InfoLine
                label="Order"
                value={`${selected.side} ${selected.quantity} ${selected.symbol}`}
              />
              <InfoLine label="Status" value={selected.status} />
              <InfoLine label="Price" value={money(selected.price)} last />
              {selected.status === "OPEN" && (
                <Button
                  kind="sell"
                  onPress={() => {
                    p.cancel(selected.id);
                    setSelected(null);
                  }}
                >
                  Cancel order
                </Button>
              )}
              <Button kind="ghost" onPress={() => setSelected(null)}>
                Close
              </Button>
            </Card>
          )}
        </View>
      </Modal>
    </Screen>
  );
}
function Toggle({
  label,
  initial = true,
}: {
  label: string;
  initial?: boolean;
}) {
  const { colors: c } = useTheme();
  const [enabled, setEnabled] = useState(initial);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      aria-checked={enabled}
      accessibilityState={{ checked: enabled }}
      onPress={() => setEnabled(!enabled)}
      style={{
        width: 46,
        height: 28,
        borderRadius: 99,
        padding: 3,
        backgroundColor: enabled ? c.pr : c.sf2,
        alignItems: enabled ? "flex-end" : "flex-start",
      }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          backgroundColor: enabled ? c.pt : c.mu,
        }}
      />
    </Pressable>
  );
}
export function Profile(p: ScreenProps) {
  const { colors: c, mode, toggle } = useTheme();
  const groupLabel = (label: string) => (
    <T
      family="mono"
      size={12}
      weight={500}
      color={c.mu}
      style={{ letterSpacing: 1.44, paddingTop: 6, lineHeight: 15 }}
    >
      {label.toUpperCase()}
    </T>
  );
  const item = (
    label: string,
    right: React.ReactNode,
    last = false,
    onPress?: () => void,
  ) => {
    const style = {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      minHeight: 50,
      borderBottomWidth: last ? 0 : 1,
      borderColor: c.ln,
    };
    const children = (
      <>
        <T size={15}>{label}</T>
        {right}
      </>
    );
    return onPress ? (
      <Pressable
        key={label}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={style}
      >
        {children}
      </Pressable>
    ) : (
      <View key={label} style={style}>
        {children}
      </View>
    );
  };
  return (
    <Screen gap={14} footer={footer("Profile", p)}>
      <Row gap={14}>
        <View
          style={{
            width: 60,
            height: 60,
            borderRadius: 30,
            backgroundColor: c.sf2,
            borderWidth: 1,
            borderColor: c.ln,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <T family="heading" size={20} weight={500}>
            AR
          </T>
        </View>
        <Col style={s.flex}>
          <T
            family="heading"
            size={22}
            weight={500}
            style={{ letterSpacing: -0.44 }}
          >
            Aarav Rao
          </T>
          <T size={13} color={c.mu}>
            aarav@example.com
          </T>
        </Col>
        <View
          style={{
            paddingVertical: 4,
            paddingHorizontal: 10,
            borderRadius: 99,
            backgroundColor: tint(c.up),
          }}
        >
          <T
            family="mono"
            size={11}
            weight={500}
            color={c.up}
            style={{ lineHeight: 15.4 }}
          >
            VERIFIED
          </T>
        </View>
      </Row>
      {groupLabel("Account")}
      <Card>
        {[
          "Funding and withdrawals",
          "Linked bank accounts",
          "Statements and tax",
        ].map((label, i) =>
          item(label, <T color={c.mu}>›</T>, i === 2, () =>
            notify(
              label,
              "This account feature will be available when the backend is connected.",
            ),
          ),
        )}
      </Card>
      {groupLabel("Security")}
      <Card>
        {[
          "Face ID login",
          "Two-factor authentication",
          "Trade confirmation lock",
        ].map((label, i) =>
          item(label, <Toggle label={label} initial={i !== 2} />, i === 2),
        )}
      </Card>
      {groupLabel("Preferences")}
      <Card>
        {item("Price alerts", <Toggle label="Price alerts" />)}
        {item(
          "Appearance",
          <T color={c.mu}>{mode === "dark" ? "Dark" : "Light"}</T>,
          false,
          toggle,
        )}
        {item("Gain and loss colors", <T color={c.mu}>Default ›</T>, true, () =>
          notify(
            "Gain and loss colors",
            "Infrared Pulse uses teal for gains and amber for losses.",
          ),
        )}
      </Card>
      <Pressable
        accessibilityRole="button"
        onPress={() => p.navigate("Welcome")}
        style={{ paddingVertical: 6 }}
      >
        <T weight={500} color={c.dn} style={{ textAlign: "center" }}>
          Log out
        </T>
      </Pressable>
    </Screen>
  );
}
