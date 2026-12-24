import { endpoint } from "@/server/http";
import { community, interact } from "@/server/community";
export const GET = endpoint(community);
export const POST = endpoint(interact);
