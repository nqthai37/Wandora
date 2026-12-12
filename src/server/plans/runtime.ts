import "server-only";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { authenticateSession } from "./session";
import { createSaveHandler } from "./save";
import { PlanStore } from "./store";
import { profile } from "../accounts";
import { groupFields } from "../proposals";

let store: PlanStore | undefined;

export function getStore(): PlanStore {
  if (!store) {
    // Persistent runtime data must not be traced into the deployment bundle.
    const path = resolve(
      /* turbopackIgnore: true */ process.env.PLAN_STORE_PATH ||
        ".data/plans.sqlite",
    );
    mkdirSync(dirname(path), { recursive: true });
    store = new PlanStore(path);
  }
  return store;
}

export const savePlan = createSaveHandler({
  currentGroup: (plan) => {
    const account = profile(getStore(), plan.creatorId);
    return account.group?.id === plan.groupId ? groupFields(account) : null;
  },
  store: getStore,
  authenticate: (request) =>
    authenticateSession(
      request,
      process.env.AUTH_SESSION_SECRET || "",
      new Date(),
    ),
  now: () => new Date(),
});
