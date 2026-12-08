import { REALTIME_SCOPE } from "$app/env/private";

import type { LayoutServerLoad } from "./$types.js";

export const load: LayoutServerLoad = ({ locals }) => {
  return {
    user: locals.user,
    realtimeScope: locals.user != null ? (REALTIME_SCOPE ?? null) : null,
  };
};
