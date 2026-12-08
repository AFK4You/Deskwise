import { getSettings, type M365Settings } from './settings.js';

// Microsoft Graph with the app registration's own identity (client credentials):
// sending mail from one mailbox via /users/{mailFrom}/sendMail – no SMTP – and reading
// profile photos (photos.ts, permission ProfilePhoto.Read.All).
// Required application permission: Mail.Send (admin consent), ideally limited to the
// sender mailbox with an Exchange application access policy / RBAC for Applications.

const GRAPH = 'https://graph.microsoft.com/v1.0';
let token: { sig: string; value: string; exp: number } | null = null;

export class GraphError extends Error {}

/**
 * Forget the cached app token. Permissions granted in Entra only show up in a new token –
 * without this they would take effect after up to an hour (token lifetime).
 */
export function resetAppToken() {
  token = null;
}

async function appToken(m: M365Settings): Promise<string> {
  if (!m.tenantId || !m.clientId || !m.clientSecret) throw new GraphError('Tenant-ID, Client-ID oder Client-Secret fehlen');
  const sig = `${m.tenantId}|${m.clientId}|${m.clientSecret}`;
  if (token && token.sig === sig && token.exp > Date.now() + 60_000) return token.value;
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(m.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: m.clientId,
      client_secret: m.clientSecret,
      scope: 'https://graph.microsoft.com/.default',
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !data.access_token) {
    throw new GraphError(`Anmeldung bei Entra fehlgeschlagen: ${(data.error_description ?? res.statusText).split('\r\n')[0]}`);
  }
  token = { sig, value: data.access_token, exp: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return token.value;
}

/** Roles (application permissions) contained in the app token, e.g. ["Mail.Send"]. */
export async function tokenRoles(): Promise<string[]> {
  const t = await appToken(await getSettings('m365'));
  try {
    const payload = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'));
    return Array.isArray(payload.roles) ? payload.roles : [];
  } catch {
    return [];
  }
}

/** GET on Microsoft Graph with the app token (raw response, e.g. for photos). */
export async function graphGet(path: string): Promise<Response> {
  const get = async () =>
    fetch(`${GRAPH}${path}`, {
      headers: { authorization: `Bearer ${await appToken(await getSettings('m365'))}` },
      signal: AbortSignal.timeout(15_000),
    });
  const res = await get();
  if (res.status !== 401) return res;
  // Token may predate a permission change in Entra: try once with a new one
  resetAppToken();
  return get();
}

export async function mailConfigured(): Promise<boolean> {
  const m = await getSettings('m365');
  return Boolean(m.mailEnabled && m.mailFrom && m.tenantId && m.clientId && m.clientSecret);
}

export async function sendMail(msg: { to: string; subject: string; html: string }) {
  const m = await getSettings('m365');
  if (!m.mailFrom) throw new GraphError('Kein Absender-Postfach eingetragen');
  const t = await appToken(m);
  const res = await fetch(`${GRAPH}/users/${encodeURIComponent(m.mailFrom)}/sendMail`, {
    method: 'POST',
    headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      message: {
        subject: msg.subject,
        body: { contentType: 'HTML', content: msg.html },
        toRecipients: [{ emailAddress: { address: msg.to } }],
      },
      saveToSentItems: false,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 202) {
    const data = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
    const hint =
      res.status === 403
        ? ' – fehlt die Anwendungsberechtigung Mail.Send (mit Administratorzustimmung) oder ist das Postfach per Richtlinie ausgeschlossen?'
        : res.status === 404
          ? ' – gibt es das Absender-Postfach?'
          : '';
    throw new GraphError(`Mailversand fehlgeschlagen (${res.status} ${data.error?.code ?? ''})${hint}`);
  }
}
