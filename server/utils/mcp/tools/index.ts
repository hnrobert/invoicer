// Every tool of the MCP endpoint, and the instructions that teach a client
// the flow through them.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerCampaignTools } from "./campaigns";
import { registerExportTools } from "./export";
import { registerFileTools } from "./files";
import { registerChannelTools } from "./channels";
import { registerItemTools } from "./items";
import { registerSessionTools } from "./session";
import { registerTitleTools } from "./titles";

export const INSTRUCTIONS = `This is invoicer, a reimbursement (报销) site: campaigns (活动) hold uploaded invoice files, the recognition results, and items (报销条目) that group the files by what was bought.

Start with whoami. If it answers signedIn: false, any other tool is refused with HTTP 401. A client that supports browser sign-in (OAuth, like the Figma MCP) then opens the site in the user's browser automatically: the user logs in and approves once, and the client receives a 30-day token. Otherwise sign in by sending a personal access token as "Authorization: Bearer <token>" (Settings → 访问令牌), or by calling login.
（先调用 whoami；未登录时其他工具会返回 401，支持浏览器登录的客户端会自动打开浏览器让你登录并授权。）

Typical flow:
1. list_campaigns (or list_organizations, then create_campaign).
2. Upload: upload_files for small files (数电票 XML/OFD, small images) by content_base64 or url. For PDFs and batches do NOT pass file bytes through a tool — tell the user to run, with their token:
   curl -H "Authorization: Bearer <token>" -F "files=@a.pdf" <site>/api/campaigns/<id>/upload
3. Poll get_campaign every few seconds until has_pending is false; read invoices[] (status qualified / manual / unqualified, extractedAmount, extractedTitle, reason).
4. Sort files into items: propose_items shows how unattached files group (this is only a proposal — items are never created automatically); adjust if needed and call confirm_item_proposal. Later use create_item / update_item with payers (several allowed; an amount left out is split evenly from the item total) and assign_invoices_to_item.
5. Review and export: submit_invoice, review_invoice, export_campaign.

Tools marked destructive act at once and cannot be undone; confirm with the user before delete_file, clear_files, delete_item, delete_title or review_invoice.
Tool arguments and results use snake_case.`;

export function registerTools(server: McpServer): void {
  registerSessionTools(server);
  registerCampaignTools(server);
  registerFileTools(server);
  registerChannelTools(server);
  registerItemTools(server);
  registerTitleTools(server);
  registerExportTools(server);
}
