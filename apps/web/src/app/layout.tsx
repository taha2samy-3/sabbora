import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { THEME_SCRIPT } from "../lib/theme-script.ts";
import { MenuCloser } from "./menu-closer.tsx";

export const metadata: Metadata = { title: "Sabbora", description: "Collaborative whiteboard" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: our own constant; sets the theme before first paint */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh">
        {children}
        <MenuCloser />
      </body>
    </html>
  );
}
