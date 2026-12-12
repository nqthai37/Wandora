import { endpoint } from "@/server/http";
import { readPlans, review } from "@/server/review";
export const GET = endpoint(readPlans);
export const POST = endpoint((store, user, body) => review(store, user, body));
