"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest, getApiErrorMessage } from "../../src/api";
import { apiUrl } from "../../src/config";

type Candle = { close: number; volume: number };

export default function MarketsPage() {
  const [markets, setMarkets] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [candle, setCandle] = useState<Candle | null>(null);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ markets: string[] }>(apiUrl("/markets"), { signal: controller.signal })
      .then((data) => setMarkets(data.markets))
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(getApiErrorMessage(cause, "Could not load markets."));
      });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    apiRequest<{ candles: Candle[] }>(
      `${apiUrl("/candles")}?market=${encodeURIComponent(selected)}&interval=1D&limit=1`,
      { signal: controller.signal },
    ).then(({ candles }) => {
      setCandle(candles[0] ?? null);
      setDetail(candles.length ? "" : "No daily candle is available yet.");
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setDetail(getApiErrorMessage(cause, "Could not load market activity."));
    });
    return () => controller.abort();
  }, [selected, revision]);

  const visible = markets?.filter((market) => market.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <main className="min-h-screen bg-[#fffdfa] px-6 py-8 text-[#190b06]">
      <div className="mx-auto max-w-6xl">
        <nav className="flex gap-6 text-sm" aria-label="Market navigation">
          <Link href="/">Nova</Link>
          <Link href="/dashboard">Trading terminal</Link>
        </nav>
        <h1 className="mb-6 mt-14 text-5xl tracking-[-.05em]">Markets</h1>
        <div className="flex flex-wrap gap-3">
          <input aria-label="Search markets" className="rounded-full border border-[#dbcfc7] bg-white px-4 py-2" placeholder="Search markets" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button type="button" className="rounded-full border border-[#dbcfc7] px-4 py-2" onClick={() => { setError(""); setRevision((value) => value + 1); }}>Refresh</button>
        </div>
        {error && <p role="alert" className="mt-5 text-red-800">{error}</p>}
        <div className="mt-8 grid gap-8 md:grid-cols-2">
          <div className="divide-y divide-[#dbcfc7]">
            {!markets && !error && <p>Loading markets…</p>}
            {visible?.length === 0 && <p>No matching markets.</p>}
            {visible?.map((market) => (
              <button key={market} type="button" aria-pressed={selected === market} className="block w-full px-3 py-4 text-left hover:bg-[#f5e9e2] aria-pressed:bg-[#f5e9e2]" onClick={() => {
                if (selected === market) return;
                setCandle(null);
                setDetail("");
                setSelected(market);
              }}>{market.replace("_", " / ")}</button>
            ))}
          </div>
          {selected && (
            <section className="rounded-3xl border border-[#dbcfc7] p-6">
              <h2 className="text-3xl">{selected.replace("_", " / ")}</h2>
              <p className="my-5">{candle ? `Daily close ${candle.close.toLocaleString()} · Volume ${candle.volume.toLocaleString()}` : detail || "Loading market activity…"}</p>
              <Link href={`/dashboard?market=${encodeURIComponent(selected)}`} className="inline-flex rounded-full bg-[#190b06] px-5 py-2.5 text-white">Trade this market</Link>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
