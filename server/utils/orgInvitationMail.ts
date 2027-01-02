import { renderCardEmail } from "email-poster/template";
import { siteTheme } from "#server/mail/theme";
import { sendMail } from "./mail";
import { siteOrigin } from "./emailVerificationMail";

/** The shape better-auth hands to `organization.sendInvitationEmail`. */
export interface OrgInvitationMail {
  id: string;
  role: string;
  email: string;
  organization: { name: string; slug: string };
  inviter: { user: { name: string } };
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

/**
 * "You have been invited to …". The invitation itself is accepted inside the
 * site after signing in, so the mail links to the organisation's members page
 * rather than to a one-click accept URL.
 */
export async function sendOrgInvitationMail(
  data: OrgInvitationMail,
): Promise<string> {
  const org = esc(data.organization.name);
  const by = esc(data.inviter.user.name);
  const url = `${siteOrigin()}/orgs/${encodeURIComponent(data.organization.slug)}/members`;
  const html = renderCardEmail(
    {
      title: `Invitation to join ${org}`,
      bodyHtml: `
        <p style="margin:0 0 12px;"><b>${by}</b> invited you to join <b>${org}</b> on Invoicer as <b>${esc(data.role)}</b>.</p>
        <p style="margin:0 0 20px;"><a href="${url}" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;">Open the invitation</a></p>
        <p style="margin:0;color:#6b7280;font-size:12px;">Sign in with ${esc(data.email)} to accept. The invitation expires in 48 hours. If you weren't expecting it, you can ignore this email.</p>`,
      preheader: `${by} invited you to join ${org}`,
    },
    siteTheme(),
  );
  return sendMail({
    to: data.email,
    subject: `Invoicer · Invitation to join ${org}`,
    body: html,
    html: true,
  });
}
