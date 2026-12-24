import { endpoint } from "@/server/http";
import { journal, markPlace } from "@/server/journal";
export const GET = endpoint(journal);
export const POST = endpoint(markPlace);
