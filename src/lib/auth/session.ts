import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { auth } from "./auth";

// Share only within the current React server render.
export const getSession = cache(async function getSession() {
  return auth.api.getSession({ headers: await headers() });
});
