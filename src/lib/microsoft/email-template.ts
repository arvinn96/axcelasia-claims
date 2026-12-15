import { appUrl } from "@/lib/microsoft/config";

/** Notification email content. Pure, so it can be unit-tested. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** An extra button in an email, e.g. "Approve" or "Return for correction" (signed one-time links). */
export type EmailAction = { label: string; url: string; kind?: "primary" | "secondary" };

export function buildEmail(opts: { name: string; message: string; url: string | null; logoUrl?: string; actions?: EmailAction[] }) {
  const logo = opts.logoUrl ?? `${appUrl()}/branding/logo`;
  const firstLine = opts.message.split("\n")[0];
  const subject = "Axcelasia Claims: " + (firstLine.length > 90 ? firstLine.slice(0, 87) + "..." : firstLine);
  const first = opts.name.split(" ")[0] || opts.name;
  const button = opts.url
    ? `<p style="margin:24px 0"><a href="${escapeHtml(opts.url)}" style="background:#0f6b80;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600">Open in Axcelasia Claims</a></p>`
    : "";
  const actions = opts.actions ?? [];
  const actionButtons = actions.length
    ? `<p style="margin:24px 0 8px">${actions
        .map((a) => {
          const primary = a.kind !== "secondary";
          const style = primary
            ? "background:#0f6b80;color:#ffffff;border:1px solid #0f6b80"
            : "background:#ffffff;color:#0f172a;border:1px solid #94a3b8";
          return `<a href="${escapeHtml(a.url)}" style="${style};padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block;margin:0 8px 8px 0">${escapeHtml(a.label)}</a>`;
        })
        .join("")}</p><p style="color:#64748b;font-size:12px;margin:0 0 16px">These buttons open a confirmation page. You must be signed in as yourself. Each link works once and expires in 7 days.</p>`
    : "";
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1e293b;max-width:560px">
<p style="margin:0 0 20px"><img src="${escapeHtml(logo)}" alt="Axcelasia" style="max-height:44px;height:auto;width:auto;border:0" /></p>
<p>Hi ${escapeHtml(first)},</p>
<p style="white-space:pre-line">${escapeHtml(opts.message)}</p>
${actionButtons}${button}
<p style="color:#64748b;font-size:12px">This is an automatic message from Axcelasia Claims. Please do not reply to this email.</p>
</div>`;
  const text = `Hi ${first},\n\n${opts.message}\n\n${actions.map((a) => `${a.label}: ${a.url}\n`).join("")}${actions.length ? "\n" : ""}${opts.url ? "Open: " + opts.url + "\n\n" : ""}This is an automatic message from Axcelasia Claims.`;
  return { subject, html, text };
}
