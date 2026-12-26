// POST /oauth/revoke — RFC 7009: a client gives a token back.
export default defineEventHandler(async (event) => {
  const form =
    (await readBody<Record<string, unknown>>(event).catch(() => null)) ?? {};
  if (typeof form.token === "string")
    await revokeAccessTokenBySecret(form.token);
  setHeader(event, "Cache-Control", "no-store");
  return {};
});
