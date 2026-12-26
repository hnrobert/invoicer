// API layer: parse the request, delegate to server/service, shape download.
import { requireCampaignAccess } from "#server/utils/campaign";
import {
  exportCampaign,
  type ExportFormat,
} from "#server/service/campaigns/exportFiles.service";

/** GET /api/campaigns/:id/export?format=csv|xlsx|zip — audit-logged export. */
export default defineEventHandler(async (event) => {
  const campaignId = Number(getRouterParam(event, "campaignId"));
  const format = (getQuery(event).format ?? "csv").toString();
  if (!["csv", "xlsx", "zip", "claim", "form", "package"].includes(format)) {
    throw createError({
      statusCode: 400,
      statusMessage: "format must be csv / xlsx / zip / claim / form / package",
    });
  }
  const { user, campaign, rights } = await requireCampaignAccess(
    event,
    campaignId,
  );
  // Optional single-channel scope: ?channelId=N limits every format to that
  // channel's items + invoices (团委/CS export their own claim packages).
  // ?status= / ?q= mirror the files tab's filter bar for the csv/xlsx/zip
  // formats — "export what I'm looking at".
  const q = getQuery(event);
  const channelId =
    typeof q.channelId === "string" && q.channelId ? Number(q.channelId) : null;
  const status =
    typeof q.status === "string" && q.status ? q.status : undefined;
  const search = typeof q.q === "string" && q.q ? q.q : undefined;
  const { body, contentType, filename } = await exportCampaign(
    user,
    campaign,
    rights,
    format as ExportFormat,
    channelId,
    { status, q: search },
  );
  // HTTP headers are ByteStrings — a Chinese campaign name in filename=
  // throws. Send an ASCII fallback plus the RFC 5987 encoded form (what
  // browsers prefer when both are present).
  const asciiFallback = filename
    .replace(/[^\x20-\x7E]/g, "_")
    .replace(/"/g, "'");
  return new Response(body, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
});
