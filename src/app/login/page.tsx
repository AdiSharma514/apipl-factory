import type { Metadata } from "next";
import { BrandLogo, BrandMark } from "@/components/layout/brand";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="flute-texture relative hidden flex-col justify-between overflow-hidden bg-navy-900 p-12 text-white lg:flex">
        <div className="flex items-end gap-5">
          <BrandLogo className="w-36" />
          <div className="mb-1 border-l border-navy-700 pl-5">
            <div className="text-lg font-bold tracking-wide">APIPL</div>
            <div className="text-xs uppercase tracking-[0.14em] text-navy-300">Factory Management System</div>
          </div>
        </div>
        <div className="max-w-md">
          <div className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-primary">Automatic 5-Ply Corrugation Plant</div>
          <h1 className="text-3xl font-semibold leading-tight">Production, WIP and dispatch on one floor-to-office system.</h1>
          <p className="mt-4 text-sm leading-relaxed text-navy-300">
            Machine-wise planning, live status, finished goods and loading — entered on the shop floor, visible to management as it happens.
          </p>
        </div>
        <div className="text-xs text-navy-300/70">Aditi Products (India) Private Limited</div>
        <svg className="pointer-events-none absolute -right-10 bottom-24 w-[420px] text-navy-800" viewBox="0 0 400 60" aria-hidden>
          <path d="M0 30 Q 12.5 0 25 30 T 50 30 T 75 30 T 100 30 T 125 30 T 150 30 T 175 30 T 200 30 T 225 30 T 250 30 T 275 30 T 300 30 T 325 30 T 350 30 T 375 30 T 400 30" fill="none" stroke="currentColor" strokeWidth="3" />
          <path d="M0 4 H400 M0 56 H400" stroke="currentColor" strokeWidth="3" />
        </svg>
      </section>
      <section className="flex items-center justify-center bg-background px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <span className="rounded-lg bg-navy-900 p-1.5"><BrandMark className="h-9" /></span>
            <div>
              <div className="text-lg font-bold tracking-wide text-navy-900">APIPL</div>
              <div className="text-xs text-muted-foreground">Factory Management System</div>
            </div>
          </div>
          <h2 className="text-2xl font-semibold text-navy-900">Sign in</h2>
          <p className="mb-8 mt-1 text-sm text-muted-foreground">Use the account issued by your administrator.</p>
          <LoginForm next={next} />
        </div>
      </section>
    </div>
  );
}
