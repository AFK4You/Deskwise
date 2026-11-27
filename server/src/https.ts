import type { FastifyInstance } from 'fastify';
import { config } from './config.js';

// Deskwise is only supported behind HTTPS (Caddy, Azure ingress, ...). Over plain HTTP the
// security headers (CSP upgrade-insecure-requests, HSTS, Secure cookies) break the app in
// the browser – so instead of a blank page we show a clear error.
//
// Only active in production. The health check stays reachable over HTTP for the
// container healthcheck and load balancer probes.

const EXEMPT = ['/api/health'];

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function errorPage(): string {
  const target = config.publicUrl.startsWith('https://') ? config.publicUrl : null;
  const link = target
    ? `<p><a href="${escapeHtml(target)}/">Weiter zu ${escapeHtml(target)}</a></p>`
    : '<p>Bitte Deskwise hinter einem HTTPS-Reverse-Proxy betreiben und <code>PUBLIC_URL</code> auf die <code>https://</code>-Adresse setzen.</p>';
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Deskwise – nur über HTTPS</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f8fafc; color: #0f172a;
         font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 32rem; margin: 1rem; padding: 2rem; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; }
  h1 { margin: 0 0 .5rem; font-size: 1.25rem; }
  a { color: #2563eb; font-weight: 600; }
  code { background: #f1f5f9; padding: 0 .25rem; border-radius: 4px; }
</style>
</head>
<body>
<main>
  <h1>Deskwise ist nur über HTTPS erreichbar</h1>
  <p>Diese Seite wurde über unverschlüsseltes HTTP aufgerufen. Aus Sicherheitsgründen (Anmeldung, Sitzungs-Cookies) wird HTTP nicht unterstützt.</p>
  ${link}
</main>
</body>
</html>`;
}

export function registerHttpsGuard(app: FastifyInstance): void {
  if (!config.isProd) return;

  if (!config.publicUrl.startsWith('https://')) {
    app.log.warn(`PUBLIC_URL (${config.publicUrl}) is not https:// – Deskwise will only show an error page. Run it behind an HTTPS reverse proxy.`);
  }

  // req.protocol honours X-Forwarded-Proto from the reverse proxy (trustProxy is enabled).
  app.addHook('onRequest', async (req, reply) => {
    if (req.protocol === 'https') return;
    const path = req.url.split('?')[0];
    if (EXEMPT.includes(path)) return;

    if (path.startsWith('/api/')) {
      return reply.code(400).send({ error: 'Deskwise ist nur über HTTPS erreichbar' });
    }
    return reply
      .code(400)
      .header('content-type', 'text/html; charset=utf-8')
      .header('cache-control', 'no-store')
      // the page has its own inline styles and nothing else
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
      .send(errorPage());
  });
}
