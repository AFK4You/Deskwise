import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import compress from '@fastify/compress';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import { config } from './config.js';
import { sql } from './db.js';
import { migrate } from './migrate.js';
import { cleanupSessions, userFromRequest, type SessionUser } from './auth.js';
import { registerOidcRoutes } from './oidc.js';
import { registerHttpsGuard } from './https.js';
import { registerApiRoutes } from './routes/api.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerScreenRoutes } from './routes/screen.js';
import { registerScimRoutes } from './routes/scim.js';
import { initEvents } from './events.js';
import { startRecurringJob } from './recurring.js';
import { startNotifyJob } from './notify.js';
import { startRetentionJob } from './retention.js';
import { startPhotoJob } from './photos.js';
import { ensureAdmin, seedDemo } from './seed.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
  interface FastifyContextConfig {
    /** Route works without a user session (login, health, office screen with its own API key). */
    public?: boolean;
  }
}

const app = Fastify({
  logger: { level: config.logLevel },
  trustProxy: config.trustProxy,
  bodyLimit: 512 * 1024,
  disableRequestLogging: config.isProd,
});

await app.register(helmet, {
  contentSecurityPolicy: {
    // Only own resources: no inline scripts/styles, no external fonts, styles or form targets
    useDefaults: false,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'"],
      'script-src-attr': ["'none'"],
      'style-src': ["'self'"],
      'img-src': ["'self'", 'data:', 'blob:'], // blob: profile photos on the office screen
      'font-src': ["'self'", 'data:'],
      'connect-src': ["'self'"],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
      'frame-ancestors': ["'none'"],
      'upgrade-insecure-requests': [],
    },
  },
  crossOriginEmbedderPolicy: false,
  frameguard: { action: 'deny' },
});
// Browser features Deskwise never uses
app.addHook('onSend', async (_req, reply) => {
  reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
});
await app.register(compress, { global: true, threshold: 1024 });
await app.register(cookie, { secret: config.sessionSecret });
await app.register(rateLimit, { global: false });
registerHttpsGuard(app);

app.decorateRequest('user', null);
app.addHook('onRequest', async (req, reply) => {
  // Decide by the route the router matched, never by the raw URL: the router decodes the path,
  // so e.g. "/%61pi/week" reaches the "/api/week" route while the raw URL does not start with "/api/".
  const route = req.routeOptions.url;
  if (!route?.startsWith('/api/')) return; // static files, SPA fallback, SCIM (own bearer auth)
  // CSRF protection for every state-changing API call (also login/logout): browsers cannot send
  // custom headers cross-site without a CORS preflight, which Deskwise never allows.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-deskwise'] !== '1') {
    return reply.code(403).send({ error: 'Ungültige Anfrage' });
  }
  // Every API route needs a session unless it is explicitly marked public
  if (req.routeOptions.config.public) return;
  const user = await userFromRequest(req);
  if (!user) return reply.code(401).send({ error: 'Nicht angemeldet' });
  req.user = user;
});

app.setErrorHandler((err, req, reply) => {
  if (err instanceof ZodError) {
    // Validation details only help during development
    return reply.code(400).send({ error: 'Ungültige Eingabe', ...(config.isProd ? {} : { details: err.issues }) });
  }
  const status = (err as { statusCode?: number }).statusCode ?? 500;
  if (status >= 500) req.log.error(err);
  return reply.code(status).send({ error: status >= 500 ? 'Interner Fehler' : (err as Error).message });
});

registerApiRoutes(app);
registerOidcRoutes(app);
registerAdminRoutes(app);
registerScreenRoutes(app);
registerScimRoutes(app);

// Serve the built web app (single container deployment)
const staticDir = config.staticDir ?? fileURLToPath(new URL('../../web/dist/', import.meta.url));
if (existsSync(staticDir)) {
  await app.register(fastifyStatic, {
    root: staticDir,
    wildcard: false,
    setHeaders(res, path) {
      res.header(
        'cache-control',
        path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    },
  });
  app.setNotFoundHandler((req, reply) => {
    let path = req.url.split('?')[0].toLowerCase();
    try {
      path = decodeURIComponent(path);
    } catch {
      return reply.code(400).send({ error: 'Ungültige Adresse' });
    }
    if (path.startsWith('/api/') || path.startsWith('/scim/') || path.startsWith('/assets/') || req.method !== 'GET') {
      return reply.code(404).send({ error: 'Nicht gefunden' });
    }
    return reply.header('cache-control', 'no-cache').sendFile('index.html');
  });
}

const log = (msg: string) => app.log.info(msg);
await migrate(log);
await ensureAdmin(log);
await seedDemo(log);
await initEvents();
startRecurringJob(log);
startNotifyJob(log);
startRetentionJob(log);
startPhotoJob(log);
setInterval(() => cleanupSessions().catch(() => {}), 3600_000).unref();

await app.listen({ port: config.port, host: config.host });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    await sql.end({ timeout: 5 });
    process.exit(0);
  });
}
