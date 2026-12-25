// API layer: parse the request, delegate to server/service.
import { getOrgRole, getSessionUser } from "#server/utils/campaign";
import { listOrgMembers } from "#server/service/orgs/org.service";

/** GET /api/orgs/:orgId/members — the members and their names (members only). */
export default defineEventHandler(async (event) => {
  const orgId = getRouterParam(event, "orgId")!;
  const user = await getSessionUser(event);
  if (!(await getOrgRole(orgId, user.id))) {
    throw createError({ statusCode: 403, statusMessage: "Forbidden" });
  }
  return listOrgMembers(orgId);
});
