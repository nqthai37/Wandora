import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Wandora · Saigon",
  description: "Explore Ho Chi Minh City and plan a day with friends.",
};
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
