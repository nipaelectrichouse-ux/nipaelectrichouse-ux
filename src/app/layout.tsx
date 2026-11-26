import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ইলেকট্রিক্যাল শপ | স্মার্ট রেট খাতা ও মাল্টি-ড্রাফট POS",
  description:
    "Offline-First ইলেকট্রিক্যাল শপ ম্যানেজমেন্ট — রেট খাতা, মেমো POS, বাকি খাতা, রিটার্ন/এক্সচেঞ্জ। IndexedDB + TiDB MySQL অটো-সিঙ্ক।",
  icons: { icon: "/shop_uploads/item_6afd9242187d8.jpg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#0f766e",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="bn" suppressHydrationWarning>
      <body className="rk-body antialiased">{children}</body>
    </html>
  );
}
