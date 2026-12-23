import "server-only";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { authenticateSession } from "./session";
import { createSaveHandler, type SaveDependencies } from "./save";
import { PlanStore, SupabasePlanStore, type AppStore } from "./store";
import { profile } from "../accounts";
import { groupFields } from "../proposals";
import { loggedSave } from "../run-log";

let store: Promise<AppStore> | undefined;

export function getStore(): Promise<AppStore> {
  if (!store) {
    const databaseUrl = process.env.DATABASE_URL;
    if (databaseUrl) {
      store = SupabasePlanStore.connect(databaseUrl);
      return store;
    }
    if (process.env.NODE_ENV === "production")
      throw new Error("Configure DATABASE_URL for the production database.");
    // Persistent runtime data must not be traced into the deployment bundle.
    const path = resolve(
      /* turbopackIgnore: true */ process.env.PLAN_STORE_PATH ||
        ".data/plans.sqlite",
    );
    mkdirSync(dirname(path), { recursive: true });
    store = Promise.resolve(new PlanStore(path));
  }
  return store!;
}

/**
 * The group as it is now, for Save to compare with the draft: a member who
 * lowered a cap after the draft was made must not see it shared.
 */
export const currentGroupOf: NonNullable<
  SaveDependencies["currentGroup"]
> = async (plan, store) => {
  const account = await profile(store, plan.creatorId);
  return account.group?.id === plan.groupId ? groupFields(account) : null;
};

const save = createSaveHandler({
  currentGroup: currentGroupOf,
  store: getStore,
  authenticate: (request) =>
    authenticateSession(
      request,
      process.env.AUTH_SESSION_SECRET || "",
      new Date(),
    ),
  now: () => new Date(),
});

export const savePlan = loggedSave(save, getStore);
