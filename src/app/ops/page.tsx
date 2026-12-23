import type { Metadata } from "next";
import Runs from "./runs";
export const metadata: Metadata = { title: "Wandora · Runs" };
export default function Page() {
  return <Runs />;
}
