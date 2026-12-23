import { opsMetrics } from "@/server/ops";
import { getStore } from "@/server/plans/runtime";
export const GET = (request: Request) => opsMetrics(request, getStore);
