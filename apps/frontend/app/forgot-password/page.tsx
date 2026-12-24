import Link from "next/link";

export default function ForgotPasswordPage() {
  return (
    <main className="min-h-screen bg-[#fffdfa] px-6 py-10 text-[#190b06]">
      <div className="mx-auto max-w-lg">
        <Link href="/" className="font-bold">Nova</Link>
        <h1 className="mb-4 mt-12 text-4xl tracking-tight">Account recovery</h1>
        <p className="mb-6 text-[#62483c]">Contact your sandbox administrator to reset your password.</p>
        <Link href="/signin" className="inline-flex rounded-full bg-[#190b06] px-5 py-2.5 text-sm text-white">Back to sign-in</Link>
      </div>
    </main>
  );
}
