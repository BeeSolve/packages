import type { PageServerLoad } from "./$types.js";

export const load: PageServerLoad = ({ locals }) => ({
  userId: locals.session.type === "valid" ? locals.session.validSession.userId : null,
});
