import { Jimp } from "jimp";
import { createError } from "h3";
import { AppDataSource } from "#server/utils/database";
import { storage } from "#server/utils/storage";
import type { AvatarResponse } from "#shared/api";

/**
 * Profile pictures. The picture is normalised once (square, 256 px, PNG) and
 * stored through the storage layer — the object store when one is configured,
 * else the uploads folder — under `avatars/<userId>.png`. The caller then
 * points the user's `image` at the route that serves it (through Better Auth,
 * so the session cache follows), with a version query so browsers pick up a
 * replacement.
 */

const SIZE = 256;
/** Decoded input cap: phone photos are far larger than an avatar needs. */
const MAX_INPUT_BYTES = 8 * 1024 * 1024;

const keyOf = (userId: string) => `avatars/${userId}.png`;
const urlOf = (userId: string, version: number) =>
  `/api/avatar/${userId}?v=${version}`;

/** The stored picture of `userId`, if any. */
export async function userAvatar(userId: string): Promise<{
  data: Buffer;
} | null> {
  const row = await AppDataSource.manager.query(
    'SELECT image FROM "user" WHERE id = $1',
    [userId],
  );
  const image: string | null = row?.[0]?.image ?? null;
  // only pictures this service stored; anything else (a provider's URL) is
  // not ours to serve
  if (!image || !image.startsWith(`/api/avatar/${userId}`)) return null;
  return { data: await storage.getBuffer(keyOf(userId)) };
}

/**
 * Set the caller's picture from a png/jpeg/webp/gif data URL, or remove it
 * with null.
 */
export async function setAvatar(
  userId: string,
  data: string | null | undefined,
): Promise<AvatarResponse> {
  if (data == null) {
    await storage.remove(keyOf(userId));
    return { ok: true, image: null };
  }
  const m = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(
    data,
  );
  if (!m) {
    throw createError({
      statusCode: 400,
      statusMessage: "Avatar must be a base64 png/jpeg/webp/gif data URL",
    });
  }
  if (m[2]!.length > MAX_INPUT_BYTES * (4 / 3)) {
    throw createError({
      statusCode: 400,
      statusMessage: "Avatar image too large (max 8 MB)",
    });
  }
  let picture: Awaited<ReturnType<typeof Jimp.read>>;
  try {
    picture = await Jimp.read(Buffer.from(m[2]!, "base64"));
  } catch {
    throw createError({ statusCode: 400, statusMessage: "Unreadable image" });
  }
  // cover-crop to a square around the centre (faces sit high: bias upward)
  const w = picture.bitmap.width;
  const h = picture.bitmap.height;
  const side = Math.min(w, h);
  picture.crop({
    x: Math.floor((w - side) / 2),
    y: Math.floor((h - side) / 4),
    w: side,
    h: side,
  });
  picture.resize({ w: SIZE, h: SIZE });
  const out = await picture.getBuffer("image/png");
  await storage.putObject(keyOf(userId), out, "image/png");
  return { ok: true, image: urlOf(userId, Date.now()) };
}
