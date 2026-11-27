import { Issuer, generators, type BaseClient } from 'openid-client';
import type { FastifyInstance } from 'fastify';
import { config, oidcEnabled } from './config.js';
import { sql } from './db.js';
import { createSession } from './auth.js';

const STATE_COOKIE = 'deskly_oidc';
const redirectUri = `${config.publicUrl}/api/auth/oidc/callback`;
let clientPromise: Promise<BaseClient> | null = null;

function getClient() {
  if (!clientPromise) {
    clientPromise = Issuer.discover(config.oidc.issuer!).then(
      (issuer) =>
        new issuer.Client({
          client_id: config.oidc.clientId!,
          client_secret: config.oidc.clientSecret,
          redirect_uris: [redirectUri],
          response_types: ['code'],
        }),
    );
    clientPromise.catch(() => (clientPromise = null));
  }
  return clientPromise;
}

export function registerOidcRoutes(app: FastifyInstance) {
  if (!oidcEnabled) return;

  app.get('/api/auth/oidc/start', async (_req, reply) => {
    const client = await getClient();
    const state = generators.state();
    const nonce = generators.nonce();
    const verifier = generators.codeVerifier();
    reply.setCookie(STATE_COOKIE, JSON.stringify({ state, nonce, verifier }), {
      path: '/api/auth/oidc',
      httpOnly: true,
      sameSite: 'lax',
      secure: config.cookieSecure,
      signed: true,
      maxAge: 600,
    });
    return reply.redirect(
      client.authorizationUrl({
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: generators.codeChallenge(verifier),
        code_challenge_method: 'S256',
      }),
    );
  });

  app.get('/api/auth/oidc/callback', async (req, reply) => {
    const fail = (reason: string) => {
      req.log.warn({ reason }, 'oidc login failed');
      return reply.redirect(`/login?error=${encodeURIComponent(reason)}`);
    };
    const raw = req.cookies[STATE_COOKIE];
    const unsigned = raw ? req.unsignCookie(raw) : null;
    reply.clearCookie(STATE_COOKIE, { path: '/api/auth/oidc' });
    if (!unsigned?.valid || !unsigned.value) return fail('state');
    const { state, nonce, verifier } = JSON.parse(unsigned.value);

    const client = await getClient();
    let claims;
    try {
      const params = client.callbackParams(req.raw);
      const tokens = await client.callback(redirectUri, params, { state, nonce, code_verifier: verifier });
      claims = tokens.claims();
    } catch (err) {
      req.log.error(err);
      return fail('callback');
    }

    const email = String(claims.email ?? claims.preferred_username ?? '').toLowerCase();
    const name = String(claims.name ?? email);
    const sub = `${claims.iss}|${claims.sub}`;
    if (!email) return fail('email');
    const domain = email.split('@')[1] ?? '';
    if (config.oidc.allowedDomains.length && !config.oidc.allowedDomains.includes(domain)) return fail('domain');

    let [user] = await sql<{ id: number; active: boolean }[]>`
      select id, active from users
      where oidc_sub = ${sub} or (oidc_sub is null and email = ${email})
      order by (oidc_sub is not null) desc limit 1`;
    if (user) {
      await sql`update users set oidc_sub = ${sub} where id = ${user.id}`;
    } else {
      if (!config.oidc.autoProvision) return fail('unknown_user');
      const role = config.oidc.adminEmails.includes(email) ? 'admin' : 'user';
      [user] = await sql<{ id: number; active: boolean }[]>`
        insert into users (email, name, oidc_sub, role) values (${email}, ${name}, ${sub}, ${role})
        returning id, active`;
    }
    if (!user.active) return fail('inactive');
    await createSession(reply, user.id);
    return reply.redirect('/');
  });
}
