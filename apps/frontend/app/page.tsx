import Image from "next/image";
import Link from "next/link";

const primary = "inline-flex rounded-full bg-[#190b06] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#472519]";

export default function LandingPage() {
  return (
    <main className="min-h-screen bg-[#fffdfa] text-[#190b06]">
      <header className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-5">
        <Link href="/" className="text-xl font-bold tracking-tight">◉ Nova</Link>
        <nav aria-label="Main navigation" className="flex flex-wrap gap-5 text-sm">
          <Link href="/markets" className="hover:underline">Markets</Link>
          <Link href="/dashboard" className="hover:underline">Trade</Link>
          <a href="#features" className="hover:underline">Features</a>
        </nav>
        <Link href="/signin" className={primary}>Sign in</Link>
      </header>

      <section className="mx-auto max-w-6xl px-6 pt-10 text-center md:pt-16">
        <h1 className="mx-auto max-w-3xl text-5xl font-medium leading-[.98] tracking-[-.06em] md:text-8xl">
          Your entry point to <span className="text-[#c54820]">crypto</span>, calmly.
        </h1>
        <p className="mx-auto mt-5 max-w-md text-[#62483c]">
          Explore perpetual markets and manage your trades from one place.
        </p>
        <div className="my-7 flex flex-wrap justify-center gap-3">
          <Link href="/signup" className={primary}>Get started</Link>
          <Link href="/dashboard" className="rounded-full border border-[#dbcfc7] px-5 py-2.5 text-sm font-semibold hover:bg-[#f5e9e2]">Open terminal</Link>
        </div>
        <Image src="/nova/hero.webp" alt="A phone held against an amber background" width={1100} height={465} priority className="mx-auto h-auto w-full max-w-5xl" />
      </section>

      <section className="bg-[#190b06] px-6 py-16 text-white md:py-24">
        <div className="mx-auto max-w-7xl">
          <h2 className="mb-8 max-w-xl text-5xl tracking-[-.055em] md:text-7xl">Made for everyday crypto.</h2>
          <Image src="/nova/everyday.webp" alt="Nova interface on an outdoor display" width={1328} height={990} className="h-auto w-full rounded-3xl" />
        </div>
      </section>

      <section id="features" className="mx-auto max-w-7xl scroll-mt-8 px-6 py-16 md:py-24">
        <h2 className="mb-8 text-5xl tracking-[-.055em] md:text-7xl">Tiles that do more.</h2>
        <Image src="/nova/tiles.webp" alt="Nova product artwork arranged in tiles" width={1328} height={975} className="h-auto w-full rounded-2xl" />
      </section>

      <section id="markets" className="scroll-mt-8 bg-[#190b06] px-6 py-16 text-white md:py-24">
        <div className="mx-auto max-w-7xl">
          <div className="grid items-center gap-10 md:grid-cols-2">
            <div>
              <h2 className="text-5xl tracking-[-.055em] md:text-7xl">Explore perpetual markets.</h2>
              <p className="my-6 text-[#e2cfc5]">View market prices, depth, and open positions in the trading terminal.</p>
              <Link href="/markets" className="inline-flex rounded-full bg-[#ff8b5d] px-5 py-2.5 text-sm font-semibold text-[#190b06] hover:bg-[#ffae8d]">Explore markets</Link>
            </div>
            <Image src="/nova/markets.webp" alt="Sculptural market artwork" width={670} height={490} className="h-auto w-full rounded-3xl" />
          </div>
          <div className="mt-16 rounded-3xl bg-gradient-to-b from-[#ff8b5d] to-[#d34f28] p-12 text-center text-[#190b06]">
            <h2 className="mb-6 text-5xl tracking-[-.055em] md:text-7xl">Start in minutes.</h2>
            <Link href="/signup" className={primary}>Create an account</Link>
          </div>
        </div>
      </section>
      <footer className="bg-[#190b06] px-6 pb-10 text-[#e2cfc5]">
        <div className="mx-auto flex max-w-7xl flex-wrap gap-6 text-sm">
          <Link href="/terms" className="hover:underline">Terms</Link>
          <Link href="/privacy" className="hover:underline">Privacy</Link>
        </div>
      </footer>
    </main>
  );
}
