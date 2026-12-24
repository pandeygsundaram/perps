import React, { useId, useState } from "react";
import { View } from "react-native";
import { scaleLinear } from "d3-scale";
import { area, line } from "d3-shape";
import Svg, { Defs, Line, LinearGradient, Path, Rect, Stop, Text } from "react-native-svg";
import { T } from "./components";
import { useTheme } from "./theme";
import { type Candle, money } from "./exchange";

export type ChartStyle = "Line" | "Candles" | "Hollow" | "OHLC";

export function PriceChart({
  candles, variant = "Line", alternate = false, average = false, volume = false,
  height = 200, accent, compact = false,
}: {
  candles: Candle[];
  variant?: ChartStyle;
  alternate?: boolean;
  average?: boolean;
  volume?: boolean;
  height?: number;
  accent?: string;
  compact?: boolean;
}) {
  const { colors } = useTheme();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [width, setWidth] = useState(320);
  const points = candles.slice(-100);
  if (!points.length) return compact ? null : <T color={colors.mu}>Waiting for chart data.</T>;

  const last = points[points.length - 1];
  const min = Math.min(...points.map((point) => point.low));
  const max = Math.max(...points.map((point) => point.high));
  const margin = Math.max(1, (max - min) * 0.12);
  const plotHeight = height - (volume ? 31 : 4);
  const plotWidth = Math.max(1, width - (compact ? 2 : 17));
  const step = plotWidth / points.length;
  const x = (index: number) => (index + 0.5) * step;
  const y = scaleLinear().domain([min - margin, max + margin]).range([plotHeight, 7]);
  const volumeY = scaleLinear().domain([0, Math.max(1, ...points.map(({ volume }) => volume))]).range([0, 20]);
  const lineColor = accent ?? colors.pr;
  const close = line<Candle>().x((_, index) => x(index)).y((point) => y(point.close))(points);
  const fill = area<Candle>().x((_, index) => x(index)).y0(plotHeight).y1((point) => y(point.close))(points);
  const markerX = Math.max(0, width - 67);
  const markerY = Math.max(1, Math.min(plotHeight - 15, y(last.close) - 8));

  function candleColor(point: Candle) {
    return point.close >= point.open
      ? alternate ? "#26a978" : colors.up
      : alternate ? "#e75259" : colors.dn;
  }

  return (
    <View onLayout={({ nativeEvent }) => setWidth(Math.max(1, nativeEvent.layout.width))}
      accessibilityRole="image" accessibilityLabel={`Price chart, ${variant}, latest ${money(last.close)}`}>
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
        <Defs>
          <LinearGradient id={id} x1="0%" x2="0%" y1="0%" y2="100%">
            <Stop offset="0%" stopColor={lineColor} stopOpacity={compact ? 0.12 : 0.34} />
            <Stop offset="100%" stopColor={lineColor} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        {!compact && y.ticks(4).map((value) => (
          <Line key={value} x1={0} x2={width} y1={y(value)} y2={y(value)} stroke={colors.ln} />
        ))}
        {variant === "Line" ? (
          <>
            <Path d={fill ?? undefined} fill={`url(#${id})`} />
            <Path d={close ?? undefined} stroke={lineColor} strokeWidth={compact ? 1.4 : 1.9} fill="none" />
            {points.length === 1 && <Line x1={0} x2={plotWidth} y1={y(last.close)} y2={y(last.close)} stroke={lineColor} />}
          </>
        ) : points.map((point, index) => {
          const center = x(index);
          const open = y(point.open);
          const closeY = y(point.close);
          const color = candleColor(point);
          const barWidth = Math.min(10, step * 0.7);
          return (
            <React.Fragment key={point.time}>
              <Line x1={center} x2={center} y1={y(point.high)} y2={y(point.low)} stroke={color} />
              {variant === "OHLC" ? (
                <Path d={`M${center - barWidth / 2},${open}H${center}M${center},${closeY}h${barWidth / 2}`} stroke={color} />
              ) : (
                <Rect x={center - barWidth / 2} y={Math.min(open, closeY)} width={barWidth}
                  height={Math.max(1, Math.abs(open - closeY))} stroke={color}
                  fill={variant === "Hollow" && point.close >= point.open ? colors.bg : color} />
              )}
            </React.Fragment>
          );
        })}
        {volume && points.map((point, index) => (
          <Rect key={point.time} x={x(index) - Math.min(9, step * 0.65) / 2} y={height - volumeY(point.volume)} width={Math.min(9, step * 0.65)}
            height={volumeY(point.volume)} fill={candleColor(point)} opacity={0.65} />
        ))}
        {average && <Path d={line<number>().x((_, index) => x(index)).y(y)(points.map((_, index) => {
          const sample = points.slice(Math.max(0, index - 9), index + 1);
          return sample.reduce((sum, point) => sum + point.close, 0) / sample.length;
        })) ?? undefined} stroke={colors.ac} strokeWidth={1.5} fill="none" />}
        {!compact && (
          <>
            <Line x1={0} x2={width} y1={y(last.close)} y2={y(last.close)} stroke={lineColor} strokeDasharray="3 4" opacity={0.7} />
            <Rect x={markerX} y={markerY} rx={5} width={67} height={16} fill={lineColor} />
            <Text x={markerX + 33.5} y={markerY + 11.5} textAnchor="middle" fontSize={9} fill={colors.pt}>{money(last.close)}</Text>
          </>
        )}
      </Svg>
    </View>
  );
}
