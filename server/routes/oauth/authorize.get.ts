// GET /oauth/authorize — where the browser lands. The client and the request
// are checked first; a signed-out user is sent to the login page and comes
// back here; a signed-in one goes on to the consent page with the request.
import { OAuthClient } from "#server/entities/oauthClient.entity";

export default defineEventHandler(async (event) => {
  const base = publicBaseUrl();
  const req = parseAuthorize(getQuery(event) as Record<string, unknown>);
  const client = req.clientId
    ? await AppDataSource.getRepository(OAuthClient).findOneBy({
        clientId: req.clientId,
      })
    : null;
  try {
    validateAuthorize(req, client, base);
  } catch (e) {
    // never redirect to the client on these: the request may be forged
    const err = e as AuthorizeError;
    return sendRedirect(
      event,
      `/oauth/consent?error=${encodeURIComponent(err.error)}&error_description=${encodeURIComponent(err.description)}`,
    );
  }
  // the request travels on in the URL; the consent form posts it back
  const qs = new URLSearchParams(
    getQuery(event) as Record<string, string>,
  ).toString();
  const user = await getSessionUser(event).catch(() => null);
  if (!user) {
    return sendRedirect(
      event,
      `/login?redirect=${encodeURIComponent(`/oauth/authorize?${qs}`)}`,
    );
  }
  return sendRedirect(event, `/oauth/consent?${qs}`);
});
