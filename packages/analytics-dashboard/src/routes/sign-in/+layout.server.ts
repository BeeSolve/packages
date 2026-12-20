import { signInLayoutLoad } from "@beesolve/dashboard-kit/server/loads.ts";

import type { LayoutServerLoad } from "./$types.js";

export const load: LayoutServerLoad = signInLayoutLoad;
