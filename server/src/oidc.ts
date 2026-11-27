import { Issuer, generators, type BaseClient } from 'openid-client';
import type { FastifyInstance } from 'fastify';
import { config } from './config.js';
import { sql } from './db.js';
import { createSession } from './auth.js';
import { accessFromEntra, ssoConfig } from './settings.js';

const STATE_COOKIE = 'deskwise_oidc';
const redirectUri = `${config.publicUrl}/api/auth/oidc/callback`;

type Sso = NonNullable<Awaited<ReturnType<typeof ssoConfig>>>;

// The client is rebuilt when tenant, client id or secret change in the admin UI.
let cached: { sig: string; client: Promise<BaseClient> } | null = null;

function getClient(sso: Sso) {
  const sig = `${sso.issuer}|${sso.clientId}|${sso.clientSecret ?? ''}`;
  if (!cached || cached.sig !== sig) {
    const client = Issuer.discover(sso.issuer).then(
      (issuer) =>
        new issuer.Client({
          client_id: sso.clientId,
          client_secret: sso.clientSecret,
          redirect_uris: [redirectUri],
          response_types: ['code'],
        }),
    );
    cached = { sig, client };
    client.catch(() => {
      if (cached?.client === client) cached = null;
    });
  }
  return cached.client;
}

/** Checks that the issuer can be discovered (used by the admin connection test). */
export async function testSso(sso: Sso) {
  const issuer = await Issuer.discover(sso.issuer);
  return { issuer: issuer.metadata.issuer, redirectUri };
}

export { redirectUri as oidcRedirectUri };

/** Local password login: everyone, only admins as emergency access while SSO is active, or nobody. */
export async function localAuthMode(): Promise<'all' | 'admins' | 'off'> {
  if (!config.localAuth) return 'off';
  return (await ssoConfig()) ? 'admins' : 'all';
}

export function registerOidcRoutes(app: FastifyInstance) {
  app.get('/api/auth/oidc/start', async (req, reply) => {
    const sso = await ssoConfig();
    if (!sso) return reply.redirect('/login');
    let client: BaseClient;
    try {
      client = await getClient(sso);
    } catch (err) {
      req.log.error(err, 'oidc discovery failed');
      return reply.redirect('/login?error=config');
    }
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
    const sso = await ssoConfig();
    if (!sso) return fail('state');
    const raw = req.cookies[STATE_COOKIE];
    const unsigned = raw ? req.unsignCookie(raw) : null;
    reply.clearCookie(STATE_COOKIE, { path: '/api/auth/oidc' });
    if (!unsigned?.valid || !unsigned.value) return fail('state');
    const { state, nonce, verifier } = JSON.parse(unsigned.value);

    let claims;
    try {
      const client = await getClient(sso);
      const params = client.callbackParams(req.raw);
      const tokens = await client.callback(redirectUri, params, { state, nonce, code_verifier: verifier });
      claims = tokens.claims();
    } catch (err) {
      req.log.error(err);
      return fail('callback');
    }

    // Entra: "email" is optional, preferred_username is the UPN, oid the object id
    const upn = String(claims.preferred_username ?? '').toLowerCase();
    const email = String(claims.email ?? upn).toLowerCase();
    const oid = typeof claims.oid === 'string' ? claims.oid : null;
    const sub = `${claims.iss}|${claims.sub}`;
    if (!email) return fail('email');
    const domain = email.split('@')[1] ?? '';
    if (sso.allowedDomains.length && !sso.allowedDomains.includes(domain)) return fail('domain');

    // Users are provisioned by SCIM (or created by an admin) – SSO never creates accounts.
    // Match: known SSO subject, Entra object id (SCIM externalId), then e-mail / UPN
    const addresses = [...new Set([email, upn].filter(Boolean))];
    const [user] = await sql<{ id: number; active: boolean }[]>`
      select id, active from users
      where oidc_sub = ${sub}
         or (${oid}::text is not null and external_id = ${oid})
         or (oidc_sub is null and (lower(email) in ${sql(addresses)} or lower(upn) in ${sql(addresses)}))
      order by (oidc_sub = ${sub}) desc nulls last, (external_id = ${oid}) desc nulls last
      limit 1`;
    if (!user) return fail('unknown_user');
    if (!user.active) return fail('inactive');

    // App roles from the token ("roles" claim) keep the admin right in sync with Entra
    const roles = Array.isArray(claims.roles) ? (claims.roles as unknown[]).map(String) : undefined;
    const access = accessFromEntra(roles, sso.adminRole, sso.userRole);
    await sql`
      update users set oidc_sub = ${sub}, upn = coalesce(upn, ${upn || null}),
        entra_roles = ${roles ? sql.array(roles) : sql`entra_roles`},
        role = coalesce(${access?.role ?? null}, role),
        planning = coalesce(${access?.planning ?? null}, planning)
      where id = ${user.id}`;
    await createSession(reply, user.id);
    return reply.redirect('/');
  });
}
