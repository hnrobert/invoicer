// API layer: parse the request, delegate to server/service.
import { getSessionUser } from "#server/utils/campaign";
import { setAvatar } from "#server/service/account/avatar.service";
import type { AvatarBody } from "#shared/api";

/** PUT /api/account/avatar — {data: dataUrl|null}: set or remove my picture. */
export default defineEventHandler(async (event) => {
  const user = await getSessionUser(event);
  const body = await readBody<AvatarBody>(event);
  return setAvatar(user.id, body?.data ?? null);
});
