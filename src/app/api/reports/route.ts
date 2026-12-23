import { endpoint } from "@/server/http";
import { listReports, reportStop } from "@/server/reports";
export const GET = endpoint(listReports);
export const POST = endpoint(reportStop);
