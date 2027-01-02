// API layer: parse the request, delegate to server/service.
import { getSessionUser } from "#server/utils/campaign";
import { searchUsers } from "#server/service/orgs/members.service";

/** GET /api/orgs/:orgId/members/search?q= — find users to add (Owner/Admin). */
export default defineEventHandler(async (event) => {
  const orgId = getRouterParam(event, "orgId")!;
  const user = await getSessionUser(event);
  const q = String(getQuery(event).q ?? "");
  return searchUsers(orgId, user.id, q);
});
