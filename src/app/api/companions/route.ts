import { endpoint } from "@/server/http";
import { companions, connect } from "@/server/companions";
export const GET = endpoint(companions);
export const POST = endpoint((db, user, body) => connect(db, user, body));
