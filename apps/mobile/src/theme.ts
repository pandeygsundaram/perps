import { createContext, useContext } from "react";

export const palettes = {
  dark: {
    bg: "#0B060D",
    sf: "#150C18",
    sf2: "#271E2A",
    tx: "#F6EDF5",
    mu: "#A290A6",
    pr: "#FF3DAD",
    pt: "#14050D",
    up: "#34F0C8",
    dn: "#FFB224",
    buy: "#34F0C8",
    buyt: "#03150F",
    sell: "#FFB224",
    sellt: "#1A1100",
    ln: "rgba(255,200,240,0.12)",
    ac: "#C9B8FF",
    hi: "#F6EDF5",
    g1: "#FF3DAD",
    g2: "#FF3DAD",
    cs: "#FF3DAD",
    gr: "6",
  },
  light: {
    bg: "#FBF6FA",
    sf: "#FFFFFF",
    sf2: "#EDECED",
    tx: "#1E1020",
    mu: "#6F5C74",
    pr: "#D81B8A",
    pt: "#FFFFFF",
    up: "#08806B",
    dn: "#A55F00",
    buy: "#22D9B8",
    buyt: "#03150F",
    sell: "#FFB224",
    sellt: "#1A1100",
    ln: "rgba(30,16,32,0.12)",
    ac: "#7A5AE0",
    hi: "#1E1020",
    g1: "#D81B8A",
    g2: "#D81B8A",
    cs: "#D81B8A",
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
