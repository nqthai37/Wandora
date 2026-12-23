import { opsRuns } from "@/server/ops";
import { getStore } from "@/server/plans/runtime";
export const GET = (request: Request) => opsRuns(request, getStore);
