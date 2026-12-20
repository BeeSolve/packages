import { defineEnvVars } from "@sveltejs/kit/env";
import * as v from "valibot";

export const variables = defineEnvVars({
  CLIENT_ERRORS_TABLE_NAME: { schema: v.string() },
  CLIENT_ERRORS_TTL_DAYS: {
    schema: v.pipe(v.string(), v.regex(/^[1-9][0-9]*$/, "Expected a positive integer")),
  },
  CLIENT_ERRORS_USERS_TABLE: { schema: v.string() },
  CLIENT_ERRORS_USERS_REVERSE_INDEX: { schema: v.string() },
});
