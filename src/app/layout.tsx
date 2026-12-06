import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Reputation Intelligence Engine",
  description:
    "Video discovery, multimodal context analysis, identity resolution, and verifiable reputation classification console.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#090d16] text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}

