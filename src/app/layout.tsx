import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Apfilter",
  description:
    "Monitor public conversations, detect reputation risks, and review evidence across social platforms.",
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

