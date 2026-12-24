import React, { useId } from "react";
import Svg, { Defs, Line, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { T } from "./components";
import { useTheme } from "./theme";
import { Candle } from "./exchange";

export type ChartStyle = "Line" | "Candles" | "Hollow" | "OHLC";
export function PriceChart({ candles, variant = "Line", alternate = false, average = false, volume = false, height = 200 }: {
  candles: Candle[];
  variant?: ChartStyle;
  alternate?: boolean;
  average?: boolean;
  volume?: boolean;
  height?: number;
}) {
  const { colors } = useTheme();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const points = candles.slice(-60);
  if (points.length < 2) return <T color={colors.mu}>Waiting for chart data.</T>;
  const min = Math.min(...points.map((point) => point.low));
  const max = Math.max(...points.map((point) => point.high));
  const maxVolume = Math.max(1, ...points.map((point) => point.volume));
  const width = 360;
  const step = width / points.length;
  const x = (index: number) => (index + 0.5) * step;
  const y = (value: number) => 8 + (max - value) / Math.max(1, max - min) * (height - 24);
  const path = (values: number[]) => values.map((value, index) => `${index ? "L" : "M"}${x(index)},${y(value)}`).join(" ");
  const close = path(points.map((point) => point.close));
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      <Defs>
        <LinearGradient id={id} x1="0%" x2="0%" y1="0%" y2="100%">
          <Stop offset="0%" stopColor={colors.pr} stopOpacity={0.32} />
          <Stop offset="100%" stopColor={colors.pr} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      {[0.25, 0.5, 0.75].map((offset) => (
        <Line key={offset} x1={0} x2={width} y1={height * offset} y2={height * offset} stroke={colors.ln} />
      ))}
      {variant === "Line" ? (
        <>
          <Path d={`${close} L${x(points.length - 1)},${height} L${x(0)},${height} Z`} fill={`url(#${id})`} />
          <Path d={close} stroke={colors.pr} strokeWidth={2} fill="none" />
        </>
      ) : points.map((point, index) => {
        const center = x(index);
        const open = y(point.open);
        const last = y(point.close);
        const color = point.close >= point.open ? (alternate ? "#259a68" : colors.up) : (alternate ? "#db4b52" : colors.dn);
        return (
          <React.Fragment key={point.time}>
            <Line x1={center} x2={center} y1={y(point.high)} y2={y(point.low)} stroke={color} />
            {variant === "OHLC" ? (
              <Path d={`M${center - step / 3},${open} H${center} M${center},${last} H${center + step / 3}`} stroke={color} />
            ) : (
              <Rect x={center - step / 3} y={Math.min(open, last)} width={step * 2 / 3}
                height={Math.max(1, Math.abs(open - last))} stroke={color}
                fill={variant === "Hollow" && point.close >= point.open ? colors.bg : color} />
            )}
          </React.Fragment>
        );
      })}
      {volume && points.map((point, index) => {
        const bar = 20 * point.volume / maxVolume;
        return <Rect key={point.time} x={x(index) - step / 3} y={height - bar} height={bar} width={step * 2 / 3} fill={colors.mu} opacity={0.45} />;
      })}
      {average && <Path d={path(points.map((_, index) => {
        const sample = points.slice(Math.max(0, index - 9), index + 1);
        return sample.reduce((sum, point) => sum + point.close, 0) / sample.length;
      }))} stroke={colors.ac} strokeWidth={1.5} fill="none" />}
    </Svg>
  );
}
