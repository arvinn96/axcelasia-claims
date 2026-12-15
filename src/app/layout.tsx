import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Axcelasia Claims" };
// Every page reads live data; never pre-render at build time.
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
