import type { Metadata } from "next";
import type { ReactNode } from "react";
import localFont from "next/font/local";
import "./globals.css";

const inter = localFont({
  src: [
    { path: "./fonts/Inter-400.ttf", weight: "400" },
    { path: "./fonts/Inter-500.ttf", weight: "500" },
    { path: "./fonts/Inter-600.ttf", weight: "600" },
  ],
  variable: "--font-sans",
  display: "swap",
});

const spaceGrotesk = localFont({
  src: [
    { path: "./fonts/SpaceGrotesk-500.ttf", weight: "500" },
    { path: "./fonts/SpaceGrotesk-700.ttf", weight: "700" },
  ],
  variable: "--font-display",
  display: "swap",
});

const mono = localFont({
  src: "./fonts/IBMPlexMono-400.ttf",
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Nova Trading",
  description: "High-performance perpetual futures trading",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${spaceGrotesk.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <body className="antialiased bg-[#0b0e11] text-[#f5f6f7] font-sans" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
