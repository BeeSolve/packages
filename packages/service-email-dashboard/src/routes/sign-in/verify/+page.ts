import { signInVerifyLoad } from "@beesolve/dashboard-kit/server/loads.ts";

import type { PageLoad } from "./$types.js";

export const load: PageLoad = signInVerifyLoad;
