// API layer: parse the request, delegate to server/service.
import { getSessionUser } from "#server/utils/campaign";
import { addMember } from "#server/service/orgs/members.service";
import type { OrgMemberAddBody } from "#shared/api";

/** POST /api/orgs/:orgId/members — {userId, role}: add an existing user (Owner/Admin). */
export default defineEventHandler(async (event) => {
  const orgId = getRouterParam(event, "orgId")!;
  const user = await getSessionUser(event);
  const body = await readBody<OrgMemberAddBody>(event);
  return addMember(orgId, user.id, body);
});
