import { setupPageLoad } from "@beesolve/dashboard-kit/server/loads.ts";

import type { PageServerLoad } from "./$types.js";

export const load: PageServerLoad = setupPageLoad;
