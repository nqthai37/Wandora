import { catalog } from "@/server/catalog";
import Workspace from "./workspace";
export default function Home() {
  return <Workspace places={catalog} />;
}
