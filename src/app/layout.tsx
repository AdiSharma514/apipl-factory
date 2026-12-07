import type { Metadata, Viewport } from "next";
import { Toaster } from "sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "APIPL Factory Management", template: "%s · APIPL" },
  description: "Production monitoring and dispatch management — Aditi Products (India) Private Limited",
  robots: { index: false, follow: false },
  applicationName: "APIPL",
};

export const viewport: Viewport = {
  themeColor: "#0c1d3a",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body>
        {children}
        <Toaster position="top-right" richColors closeButton />
      </body>
    </html>
  );
}
