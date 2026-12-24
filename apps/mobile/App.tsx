import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import {
  initialOrders,
  Order,
  OrderType,
  Route,
  Side,
  Stock,
  stocks,
} from "./src/data";
import { palettes, ThemeContext, ThemeMode } from "./src/theme";
import { Button, Row, Screen, T } from "./src/components";
import { request } from "./src/api";
import { LiveMarkets } from "./src/LiveMarkets";
import { Onboarding } from "./src/Onboarding";
import * as Screens from "./src/screens";

const routeNames: Route[] = [
  "Welcome",
  "SignIn",
  "Home",
  "Markets",
  "Detail",
  "Ticket",
  "Placed",
  "Portfolio",
  "Orders",
  "Profile",
];
function initialPreview() {
  if (Platform.OS !== "web") return { screen: "Welcome" as Route, theme: null };
  const params = new URLSearchParams(window.location.search);
  const screen = params.get("screen");
  const theme = params.get("theme");
  return {
    screen: routeNames.includes(screen as Route)
      ? (screen as Route)
      : ("Welcome" as Route),
    theme: theme === "light" || theme === "dark" ? theme : null,
  };
}
const preview = initialPreview();
const onboardingVersion = "2";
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
  const [mode, setMode] = useState<ThemeMode>(
    (preview.theme as ThemeMode) ?? "dark",
  );
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [register, setRegister] = useState(false);
  const [balanceRevision, setBalanceRevision] = useState(0);
  const [token, setToken] = useState<string | null>(null);
  const [availableBalance, setAvailableBalance] = useState<number | null>(null);
  const [replayingOnboarding, setReplayingOnboarding] = useState(false);
  const [onboarded, setOnboarded] = useState(false);
  const [history, setHistory] = useState<Route[]>([preview.screen]);
  const [stock, setStock] = useState<Stock>(stocks[0]);
  const [side, setSide] = useState<Side>("Buy");
  const [orders, setOrders] = useState<Order[]>(initialOrders);
  const [lastOrder, setLastOrder] = useState<Order | null>(
    preview.screen === "Placed"
      ? {
          id: "preview",
          symbol: "AAPL",
          side: "Buy",
          quantity: 10,
          type: "Market",
          price: 182.38,
          time: "09:42",
          day: "Today",
          status: "EXECUTED",
        }
      : null,
  );
  const [watchlist, setWatchlist] = useState(stocks.map((item) => item.symbol));
  const route = history[history.length - 1];
  const colors = palettes[mode];
  useEffect(() => {
    AsyncStorage.multiGet(["nova.appearance", "nova.onboarding.completed"])
      .then(([[, saved], [, completed]]) => {
        setOnboarded(completed === onboardingVersion);
        if (!preview.theme && (saved === "dark" || saved === "light"))
          setMode(saved);
      })
      .catch(() => {})
      .finally(() => setPreferencesReady(true));
  }, []);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    request<{ available: number }>("/balance/equity", {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    }).then(({ available }) => setAvailableBalance(available / 100)).catch(() => {
      if (!controller.signal.aborted) setAvailableBalance(null);
    });
    return () => controller.abort();
  }, [token, balanceRevision]);
  function toggle() {
    setMode((previous) => {
      const next = previous === "dark" ? "light" : "dark";
      AsyncStorage.setItem("nova.appearance", next).catch(() => {});
      return next;
    });
  }
  function navigate(next: Route) {
    if (next === "Welcome") {
      setToken(null);
      setAvailableBalance(null);
    }
    setHistory((previous) =>
      next === "Welcome" || next === "Home" ? [next] : [...previous, next],
    );
  }
  function back() {
    setHistory((previous) =>
      previous.length > 1 ? previous.slice(0, -1) : ["Home"],
    );
  }
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (route === "Home" || route === "Welcome") return false;
      back();
      return true;
    });
    return () => sub.remove();
  }, [route]);
  function submit(quantity: number, type: OrderType, price: number) {
    const order: Order = {
      id: String(Date.now()),
      symbol: stock.symbol,
      side,
      quantity,
      type,
      price: type === "Market" && stock.symbol === "AAPL" ? 182.38 : price,
      time: new Date().toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      }),
      day: "Today",
      status: type === "Market" ? "EXECUTED" : "OPEN",
    };
    setLastOrder(order);
    setOrders((previous) => [order, ...previous]);
    navigate("Placed");
  }
  const screenProps: Screens.ScreenProps = {
    navigate,
    replayOnboarding: () => setReplayingOnboarding(true),
    openAuth: (create) => {
      setRegister(create);
      if (route !== "SignIn") navigate("SignIn");
    },
    register,
    signedIn: (session) => {
      setToken(session);
      navigate("Home");
    },
    availableBalance,
    back,
    stock,
    selectStock: (value) => {
      setStock(value);
      navigate("Detail");
    },
    side,
    trade: (value) => {
      setSide(value);
      navigate("Ticket");
    },
    orders,
    submit,
    lastOrder,
    cancel: (id) =>
      setOrders((previous) =>
        previous.map((order) =>
          order.id === id ? { ...order, status: "CANCELLED" } : order,
        ),
      ),
    watchlist,
    toggleWatchlist: (symbol) =>
      setWatchlist((previous) =>
        previous.includes(symbol)
          ? previous.filter((value) => value !== symbol)
          : [...previous, symbol],
      ),
  };
  const CurrentScreen = Screens[route];
  const accountNavigation = (
    <Row gap={12} style={{ padding: 12 }}>
      <Button kind="ghost" onPress={() => navigate("Home")}>Account</Button>
      <Button kind="ghost" onPress={() => navigate("Markets")}>Markets</Button>
    </Row>
  );
  return (
    <ThemeContext.Provider value={{ mode, colors, toggle }}>
      <SafeAreaProvider>
        <SafeAreaView
          style={{ flex: 1, backgroundColor: colors.bg }}
          edges={["top", "bottom", "left", "right"]}
        >
          <StatusBar style={mode === "dark" ? "light" : "dark"} />
          {fontError ? (
            <View style={{ flex: 1, justifyContent: "center", padding: 24 }}>
              <T>Unable to load the bundled fonts. Restart the app to retry.</T>
            </View>
          ) : !loaded || !preferencesReady ? (
            <View style={{ flex: 1, justifyContent: "center" }}>
              <ActivityIndicator color={colors.pr} />
            </View>
          ) : replayingOnboarding || (!onboarded && route === "Welcome") ? (
            <Onboarding onComplete={() => {
              setOnboarded(true);
              setReplayingOnboarding(false);
              if (route === "Welcome") navigate("SignIn");
              AsyncStorage.setItem("nova.onboarding.completed", onboardingVersion).catch(() => {});
            }} />
          ) : token ? (
            route === "Markets" ? (
              <LiveMarkets
                token={token}
                onTrade={() => setBalanceRevision((value) => value + 1)}
                footer={accountNavigation}
              />
            ) : (
              <Screen footer={accountNavigation}>
                <T family="heading" size={36} weight={600}>Account</T>
                <T>Available balance</T>
                <T family="mono" size={28}>{availableBalance === null ? "Unavailable" : `${availableBalance.toLocaleString()} quote units`}</T>
                <Button kind="ghost" onPress={() => setBalanceRevision((value) => value + 1)}>Refresh balance</Button>
                <Button onPress={() => navigate("Markets")}>Browse markets</Button>
                <Button kind="ghost" onPress={() => setReplayingOnboarding(true)}>Replay onboarding</Button>
                <Button kind="ghost" onPress={() => navigate("Welcome")}>Sign out</Button>
              </Screen>
            )
          ) : (
            <KeyboardAvoidingView
              style={{ flex: 1 }}
              behavior={Platform.OS === "ios" ? "padding" : undefined}
            >
              {["Markets", "Detail", "Ticket", "Placed", "Portfolio", "Orders"].includes(route) && (
                <View style={{ paddingVertical: 8, paddingHorizontal: 20 }}>
                  <T size={12} color={colors.mu}>Demo trading · sample data and simulated orders</T>
                </View>
              )}
              <CurrentScreen key={route} {...screenProps} />
            </KeyboardAvoidingView>
          )}
        </SafeAreaView>
      </SafeAreaProvider>
    </ThemeContext.Provider>
  );
}
