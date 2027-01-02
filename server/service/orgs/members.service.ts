import { createError } from "h3";
import { auth, sqlAll } from "#server/utils/auth";
import { getOrgRole } from "#server/utils/campaign";
import { logAudit } from "#server/utils/audit";
import type { OrgMemberSearchResponse, OrgMemberAddBody } from "#shared/api";
import type { OrgRole } from "#shared/types";

/**
 * Adding existing users to an organisation, GitHub-style: an owner/admin
 * searches by username and picks from a list. What the list reveals is
 * deliberately small — username, display name, picture — so a search cannot
 * be used to harvest e-mail addresses.
 */

/** Owner/Admin only — the same people who may invite by e-mail. */
async function requireOrgManager(orgId: string, userId: string): Promise<void> {
  const role = await getOrgRole(orgId, userId);
  if (role !== "owner" && role !== "admin") {
    throw createError({ statusCode: 403, statusMessage: "Forbidden" });
  }
}

/** Users whose username or display name starts with `q`, excluding members. */
export async function searchUsers(
  orgId: string,
  userId: string,
  q: string,
): Promise<OrgMemberSearchResponse> {
  await requireOrgManager(orgId, userId);
  const term = q.trim().toLowerCase().slice(0, 40);
  if (!term) return { ok: true, users: [] };
  const rows = await sqlAll<{
    userId: string;
    name: string;
    displayName: string | null;
    image: string | null;
  }>(
    `SELECT u.id AS "userId", u.name AS name, u."displayName" AS "displayName", u.image AS image
       FROM "user" u
      WHERE (lower(u.name) LIKE $1 || '%' OR lower(coalesce(u."displayName", '')) LIKE $1 || '%')
        AND NOT EXISTS (SELECT 1 FROM member m WHERE m."organizationId" = $2 AND m."userId" = u.id)
      ORDER BY u.name
      LIMIT 8`,
    [term.replace(/[\\%_]/g, "\\$&"), orgId],
  );
  return {
    ok: true,
    users: rows.map((r) => ({
      userId: r.userId,
      name: r.name,
      displayName: r.displayName || r.name,
      image: r.image,
    })),
  };
}

/** Add `userId` to the organisation with `role`. */
export async function addMember(
  orgId: string,
  actorId: string,
  body: OrgMemberAddBody,
): Promise<{ ok: true }> {
  await requireOrgManager(orgId, actorId);
  const userId = String(body?.userId ?? "");
  const role = String(body?.role ?? "member");
  if (!userId || !role) {
    throw createError({
      statusCode: 400,
      statusMessage: "userId and role are required",
    });
  }
  // better-auth checks the user exists, is not already a member, the role is
  // one of the organisation's, and the membership limit
  // better-auth types `role` as the built-in set; custom role names are valid
  // at run time and are checked there.
  await auth.api.addMember({
    body: { userId, role: role as OrgRole, organizationId: orgId },
  });
  logAudit({
    organizationId: orgId,
    actorId,
    action: "org.member.add",
    target: userId,
    meta: { role },
  });
  return { ok: true };
}
