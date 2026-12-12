import { login, profile, changeGroup } from "@/server/accounts";
import { endpoint } from "@/server/http";
export const GET = endpoint(profile);
export const PATCH = endpoint(changeGroup);
export const POST = endpoint(
  async (store, _, body) => ({
    token: await login(
      store,
      body.handle as string,
      body.password as string,
      body.register === true,
    ),
  }),
  true,
);
