import React, { PropsWithChildren, useId, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  View,
  ViewStyle,
  useWindowDimensions,
} from "react-native";
import { SvgXml } from "react-native-svg";
import artwork from "./artwork.json";
import { useTheme, tint } from "./theme";
import { Route } from "./data";

export const fonts = {
  inter: ["Inter_400Regular", "Inter_500Medium", "Inter_600SemiBold"],
  heading: [
    "SpaceGrotesk_500Medium",
    "SpaceGrotesk_500Medium",
    "SpaceGrotesk_700Bold",
  ],
  mono: [
    "IBMPlexMono_400Regular",
    "IBMPlexMono_500Medium",
    "IBMPlexMono_600SemiBold",
  ],
};
export function T({
  children,
  size = 14,
  family = "inter",
  weight = 400,
  color,
  style,
  lines,
  ...rest
}: PropsWithChildren<{
  size?: number;
  family?: keyof typeof fonts;
  weight?: 400 | 500 | 600;
  color?: string;
  style?: StyleProp<TextStyle>;
  lines?: number;
  testID?: string;
}>) {
  const { colors } = useTheme();
  return (
    <Text
      {...rest}
      allowFontScaling={false}
      numberOfLines={lines}
      style={[
        {
          color: color ?? colors.tx,
          fontFamily: fonts[family][(weight - 400) / 100],
          fontSize: size,
          lineHeight: size * 1.4,
          includeFontPadding: false,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
export const Col = ({
  children,
  gap = 0,
  style,
}: PropsWithChildren<{ gap?: number; style?: StyleProp<ViewStyle> }>) => (
  <View style={[{ gap }, style]}>{children}</View>
);
export const Row = ({
  children,
  gap = 0,
  style,
}: PropsWithChildren<{ gap?: number; style?: StyleProp<ViewStyle> }>) => (
  <View style={[{ flexDirection: "row", alignItems: "center", gap }, style]}>
    {children}
  </View>
);
export const s = StyleSheet.create({
  spread: { justifyContent: "space-between" },
  flex: { flex: 1 },
  right: { textAlign: "right" },
});
export function Artwork({
  screen,
  index = 0,
  width,
  height,
  color,
  style,
}: {
  screen: keyof typeof artwork;
  index?: number;
  width?: number | "100%";
  height?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, mode } = useTheme();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  let xml = artwork[screen][index]
    // SvgXml forwards HTML-only attributes incorrectly to React DOM. The source
    // CSS class styles are applied explicitly below; accessibility is on View.
    .replace(/\s(?:aria-hidden|class)="[^"]*"/g, "")
    .replaceAll("{{tc}}", id)
    .replaceAll("currentColor", color ?? colors.tx)
    .replace(
      /var\(--([a-z0-9]+)\)/g,
      (_, key: keyof typeof colors) => colors[key] ?? "transparent",
    );
  // SVG ids are local per native component; the small Nova logo shares the hero's color in the HTML.
  if (screen === "Welcome screen" && index === 0)
    xml = xml.replace(/url\(#[^)]+\)/g, colors.pr);
  if (screen === "Markets watchlist" && index >= 1 && index <= 8)
    xml = xml.replace(
      "<polyline ",
      '<polyline fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ',
    );
  // Recreate the source's 6px dark chart glow with native SVG filters.
  if (mode === "dark" && xml.includes("drop-shadow")) {
    const filter = `<defs><filter id="glow${id}" x="-30%" y="-40%" width="160%" height="180%"><feGaussianBlur stdDeviation="3"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;
    xml = xml
      .replace(/(<svg[^>]*>)/, `$1${filter}`)
      .replace(/filter:drop-shadow\([^)]*\)/g, `filter:url(#glow${id})`);
  } else xml = xml.replace(/filter:drop-shadow\([^)]*\)/g, "");
  const originalWidth = Number(xml.match(/\bwidth="(\d+)"/)?.[1] ?? 342);
  const originalHeight = Number(xml.match(/\bheight="(\d+)"/)?.[1] ?? 120);
  return (
    <View
      pointerEvents="none"
      accessible={false}
      aria-hidden={true}
      style={[
        {
          width: width ?? originalWidth,
          height: height ?? originalHeight,
          flexShrink: 0,
        },
        style,
      ]}
    >
      <SvgXml xml={xml} width="100%" height="100%" />
    </View>
  );
}
export function Button({
  children,
  onPress,
  kind = "primary",
  style,
  disabled = false,
  large = false,
}: PropsWithChildren<{
  onPress: () => void;
  kind?: "primary" | "ghost" | "buy" | "sell";
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
  large?: boolean;
}>) {
  const { colors: c } = useTheme();
  const bg =
    kind === "primary"
      ? c.pr
      : kind === "buy"
        ? c.buy
        : kind === "sell"
          ? c.sell
          : "transparent";
  const fg =
    kind === "primary"
      ? c.pt
      : kind === "buy"
        ? c.buyt
        : kind === "sell"
          ? c.sellt
          : c.tx;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: large ? 54 : 52,
          borderRadius: 14,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: bg,
          borderWidth: kind === "ghost" ? 1 : 0,
          borderColor: c.ln,
          opacity: disabled ? 0.45 : pressed ? 0.72 : 1,
        },
        style,
      ]}
    >
      <T size={large ? 17 : 16} family="heading" weight={500} color={fg}>
        {children}
      </T>
    </Pressable>
  );
}
export function IconButton({
  label,
  onPress,
  screen,
  index = 0,
  active = false,
}: {
  label: string;
  onPress: () => void;
  screen: keyof typeof artwork;
  index?: number;
  active?: boolean;
}) {
  const { colors: c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: active ? c.pr : c.ln,
        backgroundColor: c.sf,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Artwork screen={screen} index={index} color={active ? c.pr : c.tx} />
    </Pressable>
  );
}
const tabs: Route[] = ["Home", "Markets", "Portfolio", "Orders", "Profile"];
export function TabBar({
  active,
  navigate,
}: {
  active: Route;
  navigate: (route: Route) => void;
}) {
  const { colors: c } = useTheme();
  return (
    <Row
      style={{
        justifyContent: "space-around",
        paddingTop: 10,
        paddingHorizontal: 8,
        paddingBottom: 20,
        borderTopWidth: 1,
        borderColor: c.ln,
        backgroundColor: c.bg,
      }}
    >
      {tabs.map((tab, i) => (
        <Pressable
          key={tab}
          accessibilityRole="tab"
          accessibilityLabel={tab}
          aria-selected={active === tab}
          accessibilityState={{ selected: active === tab }}
          onPress={() => navigate(tab)}
          style={{ minWidth: 56, minHeight: 44, alignItems: "center", gap: 4 }}
        >
          <Artwork
            screen="Home dashboard"
            index={i + 2}
            color={active === tab ? c.pr : c.mu}
          />
          <T size={11} weight={500} color={active === tab ? c.pr : c.mu}>
            {tab}
          </T>
        </Pressable>
      ))}
    </Row>
  );
}
export function Screen({
  children,
  footer,
  gap = 16,
  padding = 24,
  top = 24,
  bottom = 0,
  contentStyle,
}: PropsWithChildren<{
  footer?: React.ReactNode;
  gap?: number;
  padding?: number;
  top?: number;
  bottom?: number;
  contentStyle?: StyleProp<ViewStyle>;
}>) {
  const { colors: c } = useTheme();
  const { height } = useWindowDimensions();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView
        key={height}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          {
            flexGrow: 1,
            paddingHorizontal: padding,
            paddingTop: top,
            paddingBottom: bottom,
            gap,
          },
          contentStyle,
        ]}
      >
        {children}
      </ScrollView>
      {footer}
    </View>
  );
}
export function Heading({
  children,
  size = 32,
}: PropsWithChildren<{ size?: number }>) {
  return (
    <T
      family="heading"
      size={size}
      weight={500}
      style={{ letterSpacing: -0.03 * size }}
    >
      {children}
    </T>
  );
}
export function Chip({ value }: { value: number }) {
  const { colors: c } = useTheme();
  const color = value >= 0 ? c.up : c.dn;
  return (
    <View
      style={{
        alignSelf: "flex-end",
        borderRadius: 8,
        paddingVertical: 3,
        paddingHorizontal: 8,
        backgroundColor: tint(color),
      }}
    >
      <T
        family="mono"
        size={12}
        weight={500}
        color={color}
        style={{ lineHeight: 14 }}
      >
        {value >= 0 ? "+" : "−"}
        {Math.abs(value).toFixed(2)}%
      </T>
    </View>
  );
}
export function Segments({
  items,
  value,
  onChange,
  variant = "pill",
  bordered = false,
}: {
  items: string[];
  value: string;
  onChange: (value: string) => void;
  variant?: "pill" | "ticket" | "range";
  bordered?: boolean;
}) {
  const { colors: c } = useTheme();
  const { width } = useWindowDimensions();
  return (
    <Row
      gap={variant === "pill" ? 6 : 0}
      style={
        variant === "ticket"
          ? {
              padding: 4,
              backgroundColor: c.sf,
              borderWidth: 1,
              borderColor: c.ln,
              borderRadius: 14,
            }
          : variant === "range"
            ? { justifyContent: "space-between" }
            : undefined
      }
    >
      {items.map((item) => (
        <Pressable
          key={item}
          hitSlop={variant === "range" ? 7 : 0}
          accessibilityRole="button"
          accessibilityLabel={item}
          accessibilityState={{ selected: item === value }}
          onPress={() => onChange(item)}
          style={{
            flex: variant === "ticket" ? 1 : undefined,
            alignItems: "center",
            paddingVertical:
              variant === "ticket" ? 10 : variant === "range" ? 6 : 8,
            paddingHorizontal:
              variant === "ticket"
                ? 0
                : variant === "range"
                  ? 12
                  : width < 360
                    ? 10
                    : 14,
            borderWidth: bordered ? 1 : 0,
            borderColor: "transparent",
            borderRadius: variant === "ticket" ? 10 : 99,
            backgroundColor:
              item === value
                ? variant === "ticket"
                  ? c.sf2
                  : c.pr
                : "transparent",
          }}
        >
          <T
            family={variant === "range" ? "mono" : "inter"}
            size={variant === "ticket" ? 14 : variant === "range" ? 12 : 13}
            weight={500}
            color={item === value ? (variant === "ticket" ? c.tx : c.pt) : c.mu}
            style={{
              lineHeight:
                variant === "ticket" ? 17 : variant === "range" ? 15 : 16,
            }}
          >
            {item}
          </T>
        </Pressable>
      ))}
    </Row>
  );
}
export function Chart({ detail = false }: { detail?: boolean }) {
  const { colors: c } = useTheme();
  const [range, setRange] = useState("1D");
  return (
    <Col gap={16}>
      <Artwork
        screen={detail ? "Stock detail" : "Home dashboard"}
        index={detail ? 2 : 1}
        width="100%"
        height={detail ? 150 : 120}
      />
      <Row gap={18}>
        <Row gap={6}>
          <View
            style={{
              width: 16,
              height: 3,
              borderRadius: 2,
              backgroundColor: c.pr,
            }}
          />
          <T size={12} color={c.mu}>
            Portfolio
          </T>
        </Row>
        <Row gap={6}>
          <View
            style={{
              width: 16,
              height: 2,
              borderTopWidth: 2,
              borderStyle: "dashed",
              borderColor: c.ac,
            }}
          />
          <T size={12} color={c.mu}>
            {detail ? "50-day avg" : "Benchmark"}
          </T>
        </Row>
      </Row>
      <Segments
        items={["1D", "1W", "1M", "3M", "1Y", "ALL"]}
        value={range}
        onChange={setRange}
        variant="range"
      />
    </Col>
  );
}
export function Card({
  children,
  style,
}: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const { colors: c } = useTheme();
  const overrides = StyleSheet.flatten(style);
  return (
    <View
      style={[
        {
          paddingHorizontal:
            overrides?.paddingHorizontal ?? overrides?.padding ?? 16,
          backgroundColor: c.sf,
          borderWidth: 1,
          borderColor: c.ln,
          borderRadius: 18,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
export function InfoLine({
  label,
  value,
  last = false,
  bold = false,
  color,
}: {
  label: string;
  value: string;
  last?: boolean;
  bold?: boolean;
  color?: string;
}) {
  const { colors: c } = useTheme();
  return (
    <Row
      style={{
        justifyContent: "space-between",
        paddingVertical: 12,
        borderBottomWidth: last ? 0 : 1,
        borderColor: c.ln,
      }}
    >
      <T weight={bold ? 500 : 400} color={bold ? c.tx : c.mu}>
        {label}
      </T>
      <T family="mono" weight={bold ? 600 : color ? 500 : 400} color={color}>
        {value}
      </T>
    </Row>
  );
}
