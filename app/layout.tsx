import type { Metadata } from "next";
import { PrintJobProvider } from "@/context/PrintJobContext";
import { OfflineBanner } from "@/components/OfflineBanner";
import "./globals.css";

export const metadata: Metadata = {
  title: "MPRNT - Print Now",
  description: "Quick self-service printing from your phone",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover" as const,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <PrintJobProvider>
          <OfflineBanner />
          {children}
        </PrintJobProvider>
      </body>
    </html>
  );
}
