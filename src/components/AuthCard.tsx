import type { ReactNode } from "react";

/** The centred card used by the sign-in and set-your-own-password pages (company logo + "Expense claims"). */
export function AuthCard({ logo, companyName, children, below }: { logo: string; companyName: string; children: ReactNode; below?: ReactNode }) {
  return (
    <div className="min-h-screen bg-canvas px-4 py-10 sm:py-16">
      <div className="mx-auto w-full max-w-[26rem]">
        <main className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card sm:p-8">
          <div className="mb-7 flex items-center justify-between gap-4 border-b border-slate-100 pb-5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logo} alt={companyName} className="h-auto max-h-10 w-auto max-w-[10rem]" />
            <span className="text-[13px] font-semibold text-slate-500">Expense claims</span>
          </div>
          {children}
        </main>
        {below}
      </div>
    </div>
  );
}
