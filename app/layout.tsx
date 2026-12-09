import type { Metadata, Viewport } from "next";
import { UpdateBanner } from "@/components/UpdateBanner";
import "./globals.css";

export const metadata: Metadata = {
  title: "Zholi — online me shokët",
  description: "Luaj Zholi (remi shqiptare) online me shokët, në kohë reale.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0b3d2a",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="sq" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        {children}
        <UpdateBanner />
      </body>
    </html>
  );
}
