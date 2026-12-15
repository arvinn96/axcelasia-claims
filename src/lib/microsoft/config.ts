/**
 * Microsoft Entra ID (Microsoft 365) settings. One app registration is used for both
 * staff sign-in (OpenID Connect) and sending notification emails (Microsoft Graph, Mail.Send).
 *
 *   ENTRA_TENANT_ID      your Microsoft 365 tenant (directory) id
 *   ENTRA_CLIENT_ID      application (client) id of the app registration
 *   ENTRA_CLIENT_SECRET  client secret of the app registration
 *   APP_URL              address of this system, e.g. http://localhost:3000 or https://claims.axcelasia.com
 *   MAIL_SENDER          shared mailbox the emails come from, e.g. claims@axcelasia.com
 */
export function entraConfigured(): boolean {
  return !!(process.env.ENTRA_TENANT_ID && process.env.ENTRA_CLIENT_ID && process.env.ENTRA_CLIENT_SECRET);
}

export function mailConfigured(): boolean {
  return entraConfigured() && !!process.env.MAIL_SENDER;
}

export function appUrl(): string {
  return (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
}
