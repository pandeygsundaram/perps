import React from "react";
import { Image, View, type ImageSourcePropType } from "react-native";
import { useTheme } from "./theme";

const icons: Readonly<Record<string, ImageSourcePropType>> = {
  BTC: require("../assets/crypto/btc.png"),
  ETH: require("../assets/crypto/eth.png"),
  SOL: require("../assets/crypto/sol.png"),
  BNB: require("../assets/crypto/bnb.png"),
  XRP: require("../assets/crypto/xrp.png"),
  ADA: require("../assets/crypto/ada.png"),
  USDT: require("../assets/crypto/usdt.png"),
  USDC: require("../assets/crypto/usdc.png"),
};

export function CoinIcon({ asset, size = 34 }: { asset: string; size?: number }) {
  const { colors } = useTheme();
  const source = icons[asset];
  if (!source) return null;
  const inset = ["XRP", "SOL", "ADA", "ETH"].includes(asset) ? 7 : 0;
  return (
    <View style={{
      width: size, height: size, padding: inset, borderRadius: size / 2,
      backgroundColor: asset === "XRP" || asset === "SOL" ? "#171719" : inset ? colors.sf2 : "transparent",
    }}>
      <Image accessible={false} source={source} resizeMode="contain" style={{ width: "100%", height: "100%" }} />
    </View>
  );
}
