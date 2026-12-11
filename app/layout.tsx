import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "NPB Fantasy | The Pacific League",
  description: "A fantasy baseball league built around Nippon Professional Baseball."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}