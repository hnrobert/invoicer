import { createError } from "h3";
import { getSessionUser } from "#server/utils/campaign";
import { userAvatar } from "#server/service/account/avatar.service";

/**
 * GET /api/avatar/:userId — a user's stored profile picture (any signed-in
 * user; pictures are shown in member lists and payer pickers).
 */
export default defineEventHandler(async (event) => {
  await getSessionUser(event);
  const userId = getRouterParam(event, "userId")!;
  const avatar = await userAvatar(userId).catch(() => null);
  if (!avatar)
    throw createError({ statusCode: 404, statusMessage: "No avatar" });
  setHeader(event, "Content-Type", "image/png");
  setHeader(event, "Cache-Control", "private, max-age=86400, must-revalidate");
  return avatar.data;
});
