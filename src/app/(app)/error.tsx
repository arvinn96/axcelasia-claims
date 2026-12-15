"use client";
import Link from "next/link";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto mt-16 max-w-lg rounded-lg border border-red-200 bg-white p-6 shadow-sm">
      <h1 className="text-lg font-semibold text-slate-900">Something went wrong on this page</h1>
      <p className="mt-2 text-sm text-slate-600">
        The problem has been recorded{error.digest ? ` (reference ${error.digest})` : ""}. You can try again, or go back to the home page.
      </p>
      <div className="mt-4 flex gap-3">
        <button onClick={reset} className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700">Try again</button>
        <Link href="/" className="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50">Home</Link>
      </div>
    </div>
  );
}
