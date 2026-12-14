import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nexora CI 工作台",
  description: "科特迪瓦客户档案与员工业务工作台",
  icons: {
    icon: "/nexora-logo.webp",
    shortcut: "/nexora-logo.webp",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh">
      <body className="antialiased">{children}</body>
    </html>
  );
}
