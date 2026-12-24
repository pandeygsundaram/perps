import { createContext, useContext } from "react";

export const palettes = {
  dark: {
    bg: "#180d0a",
    sf: "#261b17",
    sf2: "#33251f",
    tx: "#fff3e8",
    mu: "#bcaa9d",
    pr: "#ff783f",
    pt: "#23100a",
    up: "#34F0C8",
    dn: "#FFB224",
    buy: "#34F0C8",
    buyt: "#03150F",
    sell: "#FFB224",
    sellt: "#1A1100",
    ln: "rgba(255,218,195,0.12)",
    ac: "#C9B8FF",
    hi: "#fff3e8",
    g1: "#ff783f",
    g2: "#ff783f",
    cs: "#ff783f",
    gr: "6",
  },
  light: {
    bg: "#fcf6ee",
    sf: "#FFFFFF",
    sf2: "#f0e3d7",
    tx: "#20130d",
    mu: "#78675c",
    pr: "#b33b0d",
    pt: "#FFFFFF",
    up: "#08806B",
    dn: "#A55F00",
    buy: "#22D9B8",
    buyt: "#03150F",
    sell: "#FFB224",
    sellt: "#1A1100",
    ln: "rgba(49,27,14,0.12)",
    ac: "#7A5AE0",
    hi: "#20130d",
    g1: "#b33b0d",
    g2: "#b33b0d",
    cs: "#b33b0d",
    gr: "0",
  },
};
export type ThemeMode = keyof typeof palettes;
export type Palette = typeof palettes.dark;
export const ThemeContext = createContext<{
  mode: ThemeMode;
  colors: Palette;
  toggle: () => void;
}>({
  mode: "dark",
  colors: palettes.dark,
  toggle: () => {},
});
export const useTheme = () => useContext(ThemeContext);
export const tint = (hex: string, opacity = 0.14) => {
  const value = parseInt(hex.slice(1), 16);
  return `rgba(${value >> 16},${(value >> 8) & 255},${value & 255},${opacity})`;
};
