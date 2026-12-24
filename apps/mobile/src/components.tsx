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
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useTheme, tint } from "./theme";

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
  const gradient = useId().replace(/[^a-zA-Z0-9]/g, "");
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
      ? "#fff8f2"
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
          borderRadius: 26,
          overflow: "hidden",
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
      {kind === "primary" && (
        <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%">
          <Defs>
            <LinearGradient id={gradient} x1="0%" y1="0%" x2="0%" y2="100%">
              <Stop offset="0%" stopColor="#ff8f62" />
              <Stop offset="100%" stopColor="#fa5b28" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill={`url(#${gradient})`} />
        </Svg>
      )}
      <T size={large ? 17 : 16} family="heading" weight={500} color={fg}>
        {children}
      </T>
    </Pressable>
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
          paddingVertical: 14,
          gap: 10,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
