// The consent page's view of a registered client: its name, nothing else.
import { OAuthClient } from "#server/entities/oauthClient.entity";

export default defineEventHandler(async (event) => {
  const id = String(getQuery(event).client_id ?? "");
  const client = id
    ? await AppDataSource.getRepository(OAuthClient).findOneBy({ clientId: id })
    : null;
  if (!client)
    throw createError({ statusCode: 404, statusMessage: "Unknown client" });
  return { ok: true, name: client.name };
});
