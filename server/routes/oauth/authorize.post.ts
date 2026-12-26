// POST /oauth/authorize — the consent form. `decision=allow` issues a code,
// anything else is a refusal; both end at the client's redirect URI.
import { OAuthClient } from "#server/entities/oauthClient.entity";

export default defineEventHandler(async (event) => {
  const base = publicBaseUrl();
  // a form post from anywhere but this site is a cross-site request
  if (!isSameOriginPost(event, base)) {
    throw createError({ statusCode: 403, statusMessage: "Forbidden" });
  }
  const form = (await readBody<Record<string, unknown>>(event)) ?? {};
  const req = parseAuthorize(form);
  const client = req.clientId
    ? await AppDataSource.getRepository(OAuthClient).findOneBy({
        clientId: req.clientId,
      })
    : null;
  try {
    validateAuthorize(req, client, base);
  } catch (e) {
    const err = e as AuthorizeError;
    return sendRedirect(
      event,
      `/oauth/consent?error=${encodeURIComponent(err.error)}&error_description=${encodeURIComponent(err.description)}`,
    );
  }
  const user = await getSessionUser(event).catch(() => null);
  if (!user) {
    const qs = new URLSearchParams(
      Object.entries(req).filter(([, v]) => v) as [string, string][],
    ).toString();
    return sendRedirect(
      event,
      `/login?redirect=${encodeURIComponent(`/oauth/authorize?${qs}`)}`,
    );
  }
  if (form.decision !== "allow") {
    return sendRedirect(
      event,
      failureRedirect(req, "access_denied", "The user refused"),
    );
  }
  // validateAuthorize has thrown by now for a missing client
  const approved: OAuthClient = client ?? (undefined as never);
  const code = issueCode({
    clientId: approved.clientId,
    redirectUri: req.redirectUri,
    codeChallenge: req.codeChallenge,
    scope: req.scope || SCOPES[0],
    userId: user.id,
  });
  approved.lastUsedAt = new Date();
  approved.createdBy ??= user.id;
  await AppDataSource.getRepository(OAuthClient).save(approved);
  const target = new URL(req.redirectUri);
  target.searchParams.set("code", code);
  if (req.state) target.searchParams.set("state", req.state);
  return sendRedirect(event, target.toString());
});
