import type { Metadata } from "next";
import Runs from "./runs";
export const metadata: Metadata = { title: "Wandora · Operations" };
export default function Page() {
  return <Runs />;
}
