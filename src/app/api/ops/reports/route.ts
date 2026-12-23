import { opsReports } from "@/server/ops";
import { getStore } from "@/server/plans/runtime";
export const GET = (request: Request) => opsReports(request, getStore);
