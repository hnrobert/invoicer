import { getSessionUser } from "#server/utils/campaign";
import { isSuperAdmin } from "#server/utils/superadmin";
import type { SessionUser } from "#server/utils/auth";

// Returns the currently authenticated user (or null): read from the session
// cookie, or from a personal access token (`Authorization: Bearer inv_…`) so
// that scripts and AI clients can check who they are acting as. Called by the
// client during SSR + after sign-in/sign-up to hydrate the shared `auth:user`
// state. `isAdmin` gates the /admin surfaces.
export default defineEventHandler(async (event) => {
  // A bad token is "not signed in" here like a missing cookie, not an error.
  const user = await getSessionUser(event).catch(
    (): SessionUser | null => null,
  );
  return {
    user,
    isAdmin: user ? await isSuperAdmin(user.id) : false,
  };
});
