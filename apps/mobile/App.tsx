import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, BackHandler, Image, KeyboardAvoidingView, Platform, Pressable, StyleSheet, View, useColorScheme } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { ArrowDownToLine, ArrowLeftRight, ChartNoAxesColumn, House, Minus, Plus, ReceiptText, Settings, WalletCards } from "lucide-react-native";
import { Funding, Orders, Positions, Transactions } from "./src/Account";
import { Button, Col, Row, Screen, T } from "./src/components";
import { Balance, Candle, formatMarket, label, Market, MarketCatalog, money, Receipt, Transaction } from "./src/exchange";
import { MarketDetail, MarketList, useMarketStream } from "./src/Markets";
import { Onboarding } from "./src/Onboarding";
import { OrderTicket } from "./src/OrderTicket";
import { PriceChart } from "./src/PriceChart";
import { SignupSetup } from "./src/SignupSetup";
import { SignIn } from "./src/SignIn";
import { palettes, ThemeContext, ThemeMode, useTheme } from "./src/theme";
import { useApi } from "./src/useApi";

const coin = require("./assets/nova-coin.jpg");
const tabs = [
  { name: "Home", icon: House }, { name: "Markets", icon: ChartNoAxesColumn },
  { name: "Trade", icon: ArrowLeftRight }, { name: "Orders", icon: ReceiptText }, { name: "Wallet", icon: WalletCards },
] as const;
type Tab = typeof tabs[number]["name"];
type Route = Tab | "Detail" | "Ticket" | "Placed" | "Funding" | "Transactions" | "Settings";
const onboardingVersion = "3";

function Coin({ size = 134 }: { size?: number }) {
  return <Image accessibilityIgnoresInvertColors source={coin} style={{ width: size, height: size, borderRadius: size / 2 }} />;
}

function Entry({ onStart, onLogin }: { onStart: () => void; onLogin: () => void }) {
  return (
    <View style={{ flex: 1, backgroundColor: "#1c0c07" }}>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs><RadialGradient id="entry-glow" cx="50%" cy="40%" rx="65%" ry="45%">
          <Stop offset="0%" stopColor="#813311" /><Stop offset="100%" stopColor="#1c0c07" />
        </RadialGradient></Defs>
        <Rect width="100%" height="100%" fill="url(#entry-glow)" />
      </Svg>
      <Col gap={18} style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <Coin />
        <T size={33} weight={600} color="#fff3e8">Nova</T>
        <T color="#f2d8ca">Your entry point to crypto, calmly.</T>
      </Col>
      <Col gap={8} style={{ padding: 24 }}>
        <Button onPress={onStart}>Get started</Button>
        <Button kind="ghost" onPress={onLogin} style={{ backgroundColor: "#1c0c07", borderColor: "#754633" }}>
          <T color="#fff3e8">I already have an account</T>
        </Button>
      </Col>
    </View>
  );
}

export default function App() {
  const [loaded, fontError] = useFonts({
    Inter_400Regular: require("./assets/fonts/Inter-400.ttf"),
    Inter_500Medium: require("./assets/fonts/Inter-500.ttf"),
    Inter_600SemiBold: require("./assets/fonts/Inter-600.ttf"),
    SpaceGrotesk_500Medium: require("./assets/fonts/SpaceGrotesk-500.ttf"),
    SpaceGrotesk_700Bold: require("./assets/fonts/SpaceGrotesk-700.ttf"),
    IBMPlexMono_400Regular: require("./assets/fonts/IBMPlexMono-400.ttf"),
    IBMPlexMono_500Medium: require("./assets/fonts/IBMPlexMono-500.ttf"),
    IBMPlexMono_600SemiBold: require("./assets/fonts/IBMPlexMono-600.ttf"),
  });
  const systemScheme = useColorScheme();
  const [mode, setMode] = useState<ThemeMode>(systemScheme === "light" ? "light" : "dark");
  const [ready, setReady] = useState(false);
  const [entry, setEntry] = useState<"Splash" | "Tour" | "Auth">("Splash");
  const [onboarded, setOnboarded] = useState(false);
  const [register, setRegister] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [replay, setReplay] = useState(false);
  const [setupEmail, setSetupEmail] = useState<string | null>(null);
  const colors = palettes[mode];

  useEffect(() => {
    AsyncStorage.multiGet(["nova.appearance", "nova.onboarding.completed"]).then(([[, appearance], [, version]]) => {
      if (appearance === "light" || appearance === "dark") setMode(appearance);
      setOnboarded(version === onboardingVersion);
    }).catch(() => {}).finally(() => setReady(true));
  }, []);
  function toggle() {
    const next = mode === "dark" ? "light" : "dark";
    setMode(next);
    void AsyncStorage.setItem("nova.appearance", next).catch(() => {});
  }
  function openAuth(create: boolean) {
    setRegister(create);
    setEntry("Auth");
  }
  function finishTour() {
    setOnboarded(true);
    void AsyncStorage.setItem("nova.onboarding.completed", onboardingVersion).catch(() => {});
    if (replay) setReplay(false);
    else openAuth(true);
  }
  useEffect(() => {
    if (token && !replay) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (replay) setReplay(false);
      else if (entry !== "Splash") setEntry("Splash");
      else return false;
      return true;
    });
    return () => subscription.remove();
  }, [entry, replay, token]);
  return (
    <ThemeContext.Provider value={{ mode, colors, toggle }}>
      <SafeAreaProvider>
        <SafeAreaView style={{ flex: 1, backgroundColor: replay || (!token && entry !== "Auth") ? "#1c0c07" : colors.bg }}>
          <StatusBar style={mode === "dark" || replay || (!token && entry !== "Auth") ? "light" : "dark"} />
          {fontError ? <T>Unable to load the bundled fonts. Restart the app to retry.</T> :
            !loaded || !ready ? <ActivityIndicator style={{ flex: 1 }} color={colors.pr} /> :
            !token && entry === "Tour" ? <Onboarding onComplete={finishTour} /> :
            token && setupEmail ? <SignupSetup email={setupEmail} finish={() => setSetupEmail(null)} back={() => {
              setSetupEmail(null);
              setToken(null);
              openAuth(false);
            }} /> :
            token ? (
              <>
                <View style={{ flex: 1, display: replay ? "none" : "flex" }}>
                  <Exchange token={token} newAccount={register} onReplay={() => setReplay(true)} onSignOut={() => {
                    setToken(null);
                    setEntry("Splash");
                  }} />
                </View>
                {replay && <Onboarding onComplete={finishTour} />}
              </>
            ) :
            entry === "Auth" ? (
              <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
                <SignIn {...{ register, openAuth }} signedIn={(session, email) => {
                  setSetupEmail(register ? email : null);
                  setToken(session);
                }} back={() => setEntry("Splash")} />
              </KeyboardAvoidingView>
            ) : <Entry onStart={() => onboarded ? openAuth(true) : setEntry("Tour")} onLogin={() => openAuth(false)} />}
        </SafeAreaView>
      </SafeAreaProvider>
    </ThemeContext.Provider>
  );
}

function Exchange(props: Omit<React.ComponentProps<typeof TradingExchange>, "markets" | "simulated">) {
  const { colors } = useTheme();
  const [revision, setRevision] = useState(0);
  const { data, error } = useApi<MarketCatalog>("/markets", undefined, revision);
  const markets = useMemo(() => data?.markets.map(formatMarket) ?? [], [data]);
  if (markets.length && data) return <TradingExchange {...props} markets={markets} simulated={data.simulated} />;
  return <Screen>
    <T color={colors.mu}>{error || (data ? "No markets available." : "Loading markets…")}</T>
    {(error || data) && <Button onPress={() => setRevision((value) => value + 1)}>Retry</Button>}
    <Button kind="ghost" onPress={props.onSignOut}>Sign out</Button>
  </Screen>;
}

function TradingExchange({ token, newAccount, onSignOut, onReplay, markets, simulated }: {
  token: string; newAccount: boolean; markets: Market[]; simulated: boolean; onSignOut: () => void; onReplay: () => void;
}) {
  const { colors, mode, toggle } = useTheme();
  const [route, setRoute] = useState<Route>(newAccount ? "Funding" : "Home");
  const [setup, setSetup] = useState(newAccount);
  const [market, setMarket] = useState<Market>(markets[0]);
  const [returnTab, setReturnTab] = useState<Tab>("Markets");
  const [ticketFrom, setTicketFrom] = useState<"Home" | "Detail">("Detail");
  const [side, setSide] = useState<"LONG" | "SHORT">("LONG");
  const [favorites, setFavorites] = useState<string[]>(markets.map(({ symbol }) => symbol));
  const [revision, setRevision] = useState(0);
  const [receipt, setReceipt] = useState<Receipt>();
  const [ordersTab, setOrdersTab] = useState("Open");
  const [selectedOrder, setSelectedOrder] = useState<string>();
  const balance = useApi<Balance>("/balance/equity", token, revision);
  const { quotes, depth, trades } = useMarketStream(markets, route === "Detail" ? market.symbol : undefined);
  const homeMarket = markets.find(({ symbol }) => symbol === "BTCUSDT") ?? markets[0];
  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem("nova.favorites").then((value) => {
      if (mounted && value) {
        const saved: unknown = JSON.parse(value);
        if (Array.isArray(saved)) setFavorites(markets.filter(({ symbol }) => saved.includes(symbol)).map(({ symbol }) => symbol));
      }
    }).catch(() => {});
    return () => { mounted = false; };
  }, [markets]);
  const refresh = () => setRevision((value) => value + 1);
  function open(next: Market, from: Tab) {
    setMarket(next);
    setReturnTab(from);
    setRoute("Detail");
  }
  function trade(value: "LONG" | "SHORT", from: "Home" | "Detail") {
    setSide(value);
    setTicketFrom(from);
    setRoute("Ticket");
  }
  function closeFunding() {
    setRoute(setup ? "Home" : "Wallet");
    setSetup(false);
  }
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (route === "Home") return false;
      if (route === "Detail") setRoute(returnTab);
      else if (route === "Ticket") setRoute(ticketFrom);
      else if (route === "Transactions") setRoute("Wallet");
      else if (route === "Funding") closeFunding();
      else if (route === "Orders" && selectedOrder) setSelectedOrder(undefined);
      else setRoute("Home");
      return true;
    });
    return () => subscription.remove();
  }, [route, returnTab, ticketFrom, setup, selectedOrder]);
  const footer = (
    <Row style={{ paddingVertical: 8, borderTopWidth: 1, borderColor: colors.ln, backgroundColor: colors.bg }}>
      {tabs.map(({ name, icon: Icon }) => (
        <Pressable key={name} accessibilityRole="tab" accessibilityState={{ selected: route === name }}
          onPress={() => { setSelectedOrder(undefined); setOrdersTab("Open"); setRoute(name); }} style={{ flex: 1, alignItems: "center", minHeight: 44 }}>
          <Icon size={20} color={route === name ? colors.pr : colors.mu} />
          <T size={10} color={route === name ? colors.pr : colors.mu}>{name}</T>
        </Pressable>
      ))}
    </Row>
  );

  if (route === "Settings") return (
    <Screen bottom={20}>
      <Button kind="ghost" onPress={() => setRoute("Home")}>‹ Home</Button>
      <T family="heading" size={32}>Settings</T>
      <Button kind="ghost" onPress={toggle}>{mode === "dark" ? "Switch to light mode" : "Switch to dark mode"}</Button>
      <Button kind="ghost" onPress={onReplay}>Replay onboarding</Button>
      <Button kind="ghost" onPress={onSignOut}>Sign out</Button>
    </Screen>
  );
  if (route === "Funding") return <Funding token={token} setup={setup} close={closeFunding} onChange={refresh} />;
  if (route === "Transactions") return <Transactions token={token} revision={revision} back={() => setRoute("Wallet")} />;
  if (route === "Orders") return <Orders markets={markets} token={token} revision={revision} footer={footer} onChange={refresh} initialOrder={selectedOrder} initialTab={ordersTab} clearOrder={() => setSelectedOrder(undefined)} />;
  if (route === "Detail") return (
    <MarketDetail key={market.symbol} token={token} market={market} quote={quotes[market.symbol]} liveDepth={depth} trades={trades} favorite={favorites.includes(market.symbol)}
      back={() => setRoute(returnTab)} trade={(value) => trade(value, "Detail")} toggleFavorite={() => {
        const next = favorites.includes(market.symbol) ? favorites.filter((symbol) => symbol !== market.symbol) : [...favorites, market.symbol];
        setFavorites(next);
        void AsyncStorage.setItem("nova.favorites", JSON.stringify(next)).catch(() => {});
      }} />
  );
  if (route === "Ticket") return (
    <OrderTicket token={token} market={market} initialSide={side} balance={balance.data} back={() => setRoute(ticketFrom)}
      complete={(order) => { setReceipt(order); refresh(); setRoute("Placed"); }} />
  );
  if (route === "Placed" && receipt) return (
    <View style={{ flex: 1, backgroundColor: "#bd4615", padding: 24, justifyContent: "space-between" }}>
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs><LinearGradient id="receipt" x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset="0%" stopColor="#ff9562" /><Stop offset="63%" stopColor="#ed642c" /><Stop offset="100%" stopColor="#9c3c1b" />
        </LinearGradient></Defs>
        <Rect width="100%" height="100%" fill="url(#receipt)" />
      </Svg>
      <Col gap={20} style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
        <Coin />
        <T size={36} family="heading" color="#fff3e8">{receipt.status === "Stop scheduled" ? "Stop scheduled" : receipt.status === "Cancelled" ? "Order closed" : "Order placed"}</T>
        <Col gap={3} style={{ width: "100%", alignItems: "center", padding: 18, borderRadius: 22, backgroundColor: "#62240962" }}>
          <T size={10} family="mono" color="#fff3e8">{label(receipt.status).toUpperCase()}</T>
          <T size={26} family="heading" color="#fff3e8">{market.pair}</T>
          <T color="#fff3e8">{receipt.filled_qty} contracts filled</T>
        </Col>
      </Col>
      <Col gap={10}>
        <Button kind="ghost" onPress={() => { setSelectedOrder(receipt.status === "Stop scheduled" ? undefined : receipt.id); setOrdersTab(receipt.status === "Stop scheduled" ? "Stops" : "Open"); setRoute("Orders"); }}>
          <T color="#fff3e8">{receipt.status === "Stop scheduled" ? "View stops" : "View order"}</T>
        </Button>
        <Button kind="ghost" style={{ backgroundColor: "#1a0c07" }} onPress={() => setRoute("Home")}><T color="#fff3e8">Back to home</T></Button>
      </Col>
    </View>
  );
  if (route === "Wallet" || route === "Home") return (
    <Overview homeAsset={homeMarket.pair.split("/")[0]} key={route} wallet={route === "Wallet"} {...{ token, revision, quotes, favorites, footer, markets, simulated }}
      balance={balance.data} balanceError={balance.error}
      open={(next) => open(next, route)} browse={() => setRoute("Markets")} funding={() => setRoute("Funding")}
      transactions={() => setRoute("Transactions")} settings={() => setRoute("Settings")} refresh={refresh}
      trade={(value) => { setMarket(homeMarket); trade(value, "Home"); }} />
  );
  return (
    <Screen footer={footer} padding={18} top={14} gap={12} bottom={20}>
      <T family="heading" size={32}>{route === "Trade" ? "Trade" : "Markets"}</T>
      {simulated && <T color={colors.mu}>Simulated trading</T>}
      <MarketList markets={markets} quotes={quotes} favorites={favorites} open={(next) => open(next, route === "Trade" ? "Trade" : "Markets")} />
    </Screen>
  );
}

function Overview({ homeAsset, wallet, token, balance, balanceError, revision, quotes, favorites, footer, markets, simulated, open, browse, funding, transactions, settings, refresh, trade }: {
  homeAsset: string; markets: Market[]; simulated: boolean; wallet: boolean; token: string; balance?: Balance; balanceError?: string; revision: number;
  quotes: ReturnType<typeof useMarketStream>["quotes"]; favorites: string[]; footer: React.ReactNode;
  open: (market: Market) => void; browse: () => void; funding: () => void; transactions: () => void;
  settings: () => void; refresh: () => void; trade: (side: "LONG" | "SHORT") => void;
}) {
  const { colors } = useTheme();
  const ledger = useApi<Transaction[]>("/balance/transactions", token, revision);
  const chart: Candle[] = [...(ledger.data ?? [])].reverse().map(({ id, balance_after }) => ({
    time: id, open: balance_after, high: balance_after, low: balance_after, close: balance_after, volume: 0,
  }));
  return (
    <Screen footer={footer} padding={18} top={14} gap={12} bottom={20}>
      <Row style={{ justifyContent: "space-between" }}>
        <Col>
          {simulated && <T size={10} color={colors.mu}>Simulated trading</T>}
          <T family="heading" size={wallet ? 30 : 23}>{wallet ? "Wallet" : "Portfolio"}</T>
        </Col>
        {wallet ? <Button kind="ghost" style={{ minHeight: 36, paddingHorizontal: 12 }} onPress={transactions}>History</Button> :
          <Pressable accessibilityRole="button" accessibilityLabel="Settings" onPress={settings}
            style={{ backgroundColor: colors.sf, borderRadius: 28, padding: 10 }}><Settings size={17} color={colors.mu} /></Pressable>}
      </Row>
      <Row gap={15}>
        {wallet && balance && balance.available + balance.locked > 0 && (
          <Svg width={112} height={112} viewBox="0 0 112 112" accessibilityLabel="Available and locked test balance">
            <Circle cx={56} cy={56} r={46} stroke={colors.sf2} strokeWidth={15} fill="none" />
            <Circle cx={56} cy={56} r={46} stroke={colors.pr} strokeWidth={15} fill="none" rotation={-90}
              originX={56} originY={56} strokeDasharray={`${2 * Math.PI * 46 * balance.available / (balance.available + balance.locked)} ${2 * Math.PI * 46}`} />
          </Svg>
        )}
        <Col gap={3} style={{ flex: 1 }}>
          <T size={10} family="mono" color={colors.mu}>TOTAL BALANCE</T>
          <T family="heading" size={wallet ? 30 : 40}>{balance ? `$${money(balance.available + balance.locked)}` : "—"}</T>
          <T size={11} color={colors.mu}>{balanceError || (balance ? `${money(balance.available)} available · ${money(balance.locked)} locked` : "Loading balance…")}</T>
        </Col>
      </Row>
      {ledger.error ? <T color={colors.mu}>{ledger.error}</T> : chart.length > 0 ?
        <PriceChart compact candles={chart} height={wallet ? 115 : 134} accent={wallet ? colors.up : colors.pr} /> :
        <T size={11} color={colors.mu}>{ledger.data ? "Balance history appears after your first transfer." : "Loading balance history…"}</T>}
      {wallet ? <Button kind="ghost" onPress={funding}>Transfer test balance</Button> : (
        <Row gap={9}>
          {[
            { label: `Buy ${homeAsset}`, Icon: Plus, action: () => trade("LONG") },
            { label: `Sell ${homeAsset}`, Icon: Minus, action: () => trade("SHORT") },
            { label: "Markets", Icon: ArrowLeftRight, action: browse },
            { label: "Deposit", Icon: ArrowDownToLine, action: funding },
          ].map(({ label, Icon, action }) => <Pressable key={label} accessibilityRole="button" onPress={action} style={{ flex: 1, gap: 4, alignItems: "center" }}>
            <View style={{ width: "100%", alignItems: "center", paddingVertical: 10, borderRadius: 14, backgroundColor: colors.sf }}>
              <Icon size={20} color={colors.pr} />
            </View>
            <T size={10}>{label}</T>
          </Pressable>)}
        </Row>
      )}
      <Row style={{ justifyContent: "space-between" }}>
        <T size={16} weight={600}>{wallet ? "Positions" : "Watchlist"}</T>
        <Pressable accessibilityRole="button" onPress={wallet ? refresh : browse} hitSlop={8}>
          <T size={11} color={colors.pr}>{wallet ? "Refresh" : "See all ›"}</T>
        </Pressable>
      </Row>
      {wallet ? <Positions markets={markets} token={token} revision={revision} open={open} /> : <MarketList watchlist {...{ markets, quotes, favorites, open }} />}
    </Screen>
  );
}
