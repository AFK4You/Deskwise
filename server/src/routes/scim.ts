import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql, isUniqueViolation } from '../db.js';
import { config } from '../config.js';
import { verifyApiKey } from '../apikeys.js';
import { accessFromEntra, getSettings } from '../settings.js';
import { deactivateUser } from '../users.js';
import { publish } from '../events.js';

// SCIM 2.0 (RFC 7643/7644) user provisioning for Microsoft Entra ID.
//   Tenant URL:   https://<deskwise>/scim/v2
//   Secret token: API key with scope "scim" (Verwaltung → Microsoft 365)
// Users are matched by userName (UPN) / e-mail, externalId (recommended: Entra objectId)
// is stored and also used to link SSO logins. Deleting a user only deactivates it.
// The enterprise extension's "department" becomes the Deskwise team, the app roles
// ("roles", mapped from AppRoleAssignmentsComplex([appRoleAssignments])) decide who is admin.

const BASE = '/scim/v2';
const S_USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
const S_ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';
const S_LIST = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const S_PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
const S_ERROR = 'urn:ietf:params:scim:api:messages:2.0:Error';
const S_GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group';

type Row = {
  id: number;
  email: string;
  name: string;
  upn: string | null;
  external_id: string | null;
  active: boolean;
  team: string | null;
  entra_roles: string[] | null;
  created_at: Date;
};

/** The fields Deskwise keeps from a SCIM user. undefined = not part of the request. */
type Fields = {
  userName?: string;
  email?: string;
  name?: string;
  givenName?: string;
  familyName?: string;
  externalId?: string | null;
  active?: boolean;
  department?: string | null;
  /** App role changes in request order: set (POST/PUT/replace), add or remove */
  roleOps?: { op: 'set' | 'add' | 'remove'; values: string[] }[];
};

class ScimError extends Error {
  constructor(
    public status: number,
    message: string,
    public scimType?: string,
  ) {
    super(message);
  }
}

const select = sql`
  select u.id, u.email, u.name, u.upn, u.external_id, u.active, t.name as team, u.entra_roles, u.created_at
  from users u left join teams t on t.id = u.team_id`;

function toScim(u: Row) {
  return {
    schemas: [S_USER, S_ENTERPRISE],
    id: String(u.id),
    externalId: u.external_id ?? undefined,
    userName: u.upn ?? u.email,
    displayName: u.name,
    name: { formatted: u.name },
    active: u.active,
    emails: [{ value: u.email, type: 'work', primary: true }],
    roles: (u.entra_roles ?? []).map((r) => ({ value: r, display: r, type: 'WindowsAzureActiveDirectoryRole', primary: false })),
    [S_ENTERPRISE]: { department: u.team ?? undefined },
    meta: {
      resourceType: 'User',
      created: new Date(u.created_at).toISOString(),
      location: `${config.publicUrl}${BASE}/Users/${u.id}`,
    },
  };
}

const bool = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() === 'true' : Boolean(v));
const str = (v: unknown) => (v === null || v === undefined ? undefined : String(v).trim());

function workEmail(emails: unknown): string | undefined {
  if (!Array.isArray(emails)) return undefined;
  const e = emails.find((x) => x?.primary === true || x?.primary === 'True') ?? emails.find((x) => x?.type === 'work') ?? emails[0];
  return str(e?.value);
}

/**
 * SCIM roles → role values. Entra (AppRoleAssignmentsComplex) sends
 * {value: "{\"id\":\"…\",\"value\":\"Admin\",\"displayName\":\"Admin\"}"} – the role as a JSON string –
 * other clients send {value: "Admin", display: "Admin"} or plain strings.
 */
function roleValues(v: unknown): string[] {
  const list = Array.isArray(v) ? v : v === null || v === undefined ? [] : [v];
  const one = (r: unknown): string | undefined => {
    if (r && typeof r === 'object') {
      const o = r as Record<string, unknown>;
      return one(o.value) ?? str(o.displayName) ?? str(o.display);
    }
    const s = str(r);
    if (s?.startsWith('{')) {
      try {
        const o = JSON.parse(s) as Record<string, unknown>;
        return str(o.value) ?? str(o.displayName);
      } catch {
        return s;
      }
    }
    return s;
  };
  return [...new Set(list.map(one).filter((x): x is string => Boolean(x)))];
}

/** Full resource (POST/PUT) → fields */
function fromResource(body: Record<string, unknown>): Fields {
  const name = (body.name ?? {}) as Record<string, unknown>;
  const ent = (body[S_ENTERPRISE] ?? {}) as Record<string, unknown>;
  return {
    userName: str(body.userName),
    email: workEmail(body.emails),
    name: str(body.displayName) ?? str(name.formatted),
    givenName: str(name.givenName),
    familyName: str(name.familyName),
    externalId: str(body.externalId) ?? null,
    active: body.active === undefined ? true : bool(body.active),
    department: str(ent.department) ?? null,
    roleOps: body.roles === undefined ? undefined : [{ op: 'set', values: roleValues(body.roles) }],
  };
}

/** Applies one PATCH path/value to the field set (Entra sends e.g. path "active", value "False"). */
function applyPath(f: Fields, path: string, value: unknown, remove: boolean, kind: 'add' | 'replace' | 'remove' = 'replace') {
  const p = path.trim();
  const lower = p.toLowerCase();
  const v = remove ? null : value;
  if (lower === 'username') f.userName = str(v);
  else if (lower === 'displayname' || lower === 'name.formatted') f.name = str(v);
  else if (lower === 'name.givenname') f.givenName = str(v) ?? '';
  else if (lower === 'name.familyname') f.familyName = str(v) ?? '';
  else if (lower === 'externalid') f.externalId = str(v) ?? null;
  else if (lower === 'active') f.active = remove ? false : bool(v);
  else if (lower === 'roles' || lower.startsWith('roles[')) {
    // Entra always sends the complete list of assigned app roles as "Add" and never "Remove"
    // (known behaviour), so add/replace both replace the list – otherwise a revoked admin role would stay.
    const op = kind === 'remove' ? 'remove' : 'set';
    // "remove roles" without value clears them
    const values = roleValues(value);
    (f.roleOps ??= []).push(op === 'remove' && !values.length ? { op: 'set', values: [] } : { op, values });
  } else if (lower.startsWith('emails')) f.email = Array.isArray(v) ? workEmail(v) : str(v);
  else if (lower === `${S_ENTERPRISE}:department`.toLowerCase()) f.department = str(v) ?? null;
  else if (lower === S_ENTERPRISE.toLowerCase() && v && typeof v === 'object') {
    const d = (v as Record<string, unknown>).department;
    if (d !== undefined) f.department = str(d) ?? null;
  }
  // other attributes (phone numbers, addresses, ...) are not used by Deskwise
}

function fromPatch(body: Record<string, unknown>): Fields {
  const ops = body.Operations;
  if (!Array.isArray(ops)) throw new ScimError(400, 'Operations fehlt', 'invalidSyntax');
  const f: Fields = {};
  for (const op of ops) {
    const kind = String(op?.op ?? '').toLowerCase();
    if (!['add', 'replace', 'remove'].includes(kind)) throw new ScimError(400, `Unbekannte Operation ${op?.op}`, 'invalidSyntax');
    if (op.path) applyPath(f, String(op.path), op.value, kind === 'remove', kind as 'add' | 'replace' | 'remove');
    else if (op.value && typeof op.value === 'object') {
      for (const [k, v] of Object.entries(op.value as Record<string, unknown>)) {
        if (k === 'name' && v && typeof v === 'object') {
          for (const [nk, nv] of Object.entries(v as Record<string, unknown>)) applyPath(f, `name.${nk}`, nv, false);
        } else applyPath(f, k, v, false, kind as 'add' | 'replace' | 'remove');
      }
    }
  }
  return f;
}

async function teamId(department: string | null | undefined): Promise<number | null | undefined> {
  if (department === undefined) return undefined;
  if (!department) return null;
  const [t] = await sql<{ id: number }[]>`
    insert into teams (name) values (${department})
    on conflict (name) do update set name = excluded.name returning id`;
  return t.id;
}

async function load(id: number): Promise<Row> {
  const [u] = await sql<Row[]>`${select} where u.id = ${id}`;
  if (!u) throw new ScimError(404, `User ${id} nicht gefunden`);
  return u;
}

function displayName(f: Fields, fallback: string) {
  return f.name || [f.givenName, f.familyName].filter(Boolean).join(' ') || fallback;
}

async function createUser(f: Fields): Promise<Row> {
  const upn = f.userName?.toLowerCase();
  const email = (f.email ?? (upn?.includes('@') ? upn : undefined))?.toLowerCase();
  if (!upn || !email) throw new ScimError(400, 'userName bzw. E-Mail fehlt', 'invalidValue');

  // An existing user (e.g. created by an SSO login or by hand) is taken over instead of duplicated
  const [existing] = await sql<{ id: number; external_id: string | null }[]>`
    select id, external_id from users
    where lower(email) in ${sql([email, upn])} or lower(upn) in ${sql([email, upn])}
    order by id limit 1`;
  if (existing) {
    if (existing.external_id && f.externalId && existing.external_id !== f.externalId) {
      throw new ScimError(409, 'Benutzer existiert bereits', 'uniqueness');
    }
    await updateUser(existing.id, { ...f, active: f.active ?? true });
    return load(existing.id);
  }

  const m = await getSettings('m365');
  const roles = applyRoleOps(null, f.roleOps);
  const access = accessFromEntra(roles, m.adminRole, m.userRole) ?? { role: 'user', planning: true };
  try {
    const [u] = await sql<{ id: number }[]>`
      insert into users (email, name, upn, external_id, team_id, role, planning, entra_roles, active)
      values (${email}, ${displayName(f, email)}, ${upn}, ${f.externalId ?? null}, ${(await teamId(f.department)) ?? null},
              ${access.role}, ${access.planning}, ${roles ? sql.array(roles) : null}, ${f.active ?? true})
      returning id`;
    return load(u.id);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ScimError(409, 'Benutzer existiert bereits', 'uniqueness');
    throw err;
  }
}

function applyRoleOps(current: string[] | null, ops: Fields['roleOps']): string[] | null {
  if (!ops?.length) return current;
  let roles = [...(current ?? [])];
  const norm = (r: string) => r.toLowerCase();
  for (const o of ops) {
    if (o.op === 'set') roles = [...o.values];
    else if (o.op === 'add') roles = [...roles, ...o.values.filter((v) => !roles.some((r) => norm(r) === norm(v)))];
    else roles = roles.filter((r) => !o.values.some((v) => norm(v) === norm(r)));
  }
  return roles;
}

async function updateUser(id: number, f: Fields) {
  const [cur] = await sql<{ name: string; active: boolean; entra_roles: string[] | null }[]>`
    select name, active, entra_roles from users where id = ${id}`;
  if (!cur) throw new ScimError(404, `User ${id} nicht gefunden`);
  const patch: Record<string, unknown> = {};
  if (f.userName) patch.upn = f.userName.toLowerCase();
  if (f.email) patch.email = f.email.toLowerCase();
  if (f.name !== undefined || f.givenName !== undefined || f.familyName !== undefined) {
    const n = displayName(f, '');
    if (n) patch.name = n;
  }
  if (f.externalId !== undefined) patch.external_id = f.externalId;
  const team = await teamId(f.department);
  if (team !== undefined) patch.team_id = team;
  if (f.active === true) patch.active = true;
  if (f.roleOps?.length) {
    const roles = applyRoleOps(cur.entra_roles, f.roleOps)!;
    patch.entra_roles = sql.array(roles);
    const m = await getSettings('m365');
    const access = accessFromEntra(roles, m.adminRole, m.userRole)!;
    patch.role = access.role;
    patch.planning = access.planning;
  }
  try {
    if (Object.keys(patch).length) await sql`update users set ${sql(patch)} where id = ${id}`;
  } catch (err) {
    if (isUniqueViolation(err)) throw new ScimError(409, 'E-Mail bzw. externalId wird schon verwendet', 'uniqueness');
    throw err;
  }
  if (f.active === false && cur.active) await deactivateUser(id);
}

/** Supports the filters Entra uses: attr eq "value" for userName, externalId, emails, id */
async function list(filter: string | undefined, startIndex: number, count: number) {
  let where = sql`true`;
  if (filter) {
    const m = /^\s*([\w.:\[\]" ]+?)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(filter);
    if (!m) throw new ScimError(400, `Filter nicht unterstützt: ${filter}`, 'invalidFilter');
    const attr = m[1].toLowerCase();
    const value = m[2].replace(/\\(.)/g, '$1');
    const v = value.toLowerCase();
    if (attr === 'username') where = sql`(lower(u.upn) = ${v} or (u.upn is null and lower(u.email) = ${v}))`;
    else if (attr === 'externalid') where = sql`u.external_id = ${value}`;
    else if (attr.startsWith('emails')) where = sql`lower(u.email) = ${v}`;
    else if (attr === 'id') where = /^\d+$/.test(value) ? sql`u.id = ${Number(value)}` : sql`false`;
    else throw new ScimError(400, `Filter-Attribut nicht unterstützt: ${m[1]}`, 'invalidFilter');
  }
  const [{ total }] = await sql<{ total: number }[]>`select count(*)::int as total from users u where ${where}`;
  const rows = await sql<Row[]>`${select} where ${where} order by u.id offset ${startIndex - 1} limit ${count}`;
  return { schemas: [S_LIST], totalResults: total, startIndex, itemsPerPage: rows.length, Resources: rows.map(toScim) };
}

function send(reply: FastifyReply, status: number, body?: unknown) {
  reply.code(status).header('content-type', 'application/scim+json; charset=utf-8');
  return status === 204 ? reply.send() : reply.send(body);
}

export function registerScimRoutes(app: FastifyInstance) {
  app.register(async (scim) => {
    // Entra sends application/scim+json
    // Same parser as for application/json: rejects __proto__ / constructor.prototype keys
    scim.addContentTypeParser(['application/scim+json'], { parseAs: 'string' }, scim.getDefaultJsonParser('error', 'error'));
    // Entra sends at most a few requests per second; this only limits abuse
    scim.addHook('onRoute', (route) => {
      route.config = { ...(route.config ?? {}), rateLimit: { max: 600, timeWindow: '1 minute' } } as typeof route.config;
    });

    // SCIM_DEBUG=true logs every SCIM request (method, path, body – never the token) for troubleshooting
    if (process.env.SCIM_DEBUG === 'true') {
      scim.addHook('preHandler', async (req: FastifyRequest) => {
        req.log.info({ scim: { method: req.method, url: req.url, body: req.body ?? null } }, 'scim request');
      });
      scim.addHook('onResponse', async (req: FastifyRequest, reply: FastifyReply) => {
        req.log.info({ scim: { method: req.method, url: req.url, status: reply.statusCode } }, 'scim response');
      });
    }

    scim.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
      if (!(await verifyApiKey(req, 'scim'))) {
        return send(reply, 401, { schemas: [S_ERROR], status: '401', detail: 'Ungültiges SCIM-Token' });
      }
    });

    scim.setErrorHandler((err, req, reply) => {
      if (err instanceof ScimError) {
        return send(reply, err.status, { schemas: [S_ERROR], status: String(err.status), scimType: err.scimType, detail: err.message });
      }
      // e.g. invalid JSON or forbidden __proto__ keys from the body parser, rate limit
      const status = (err as { statusCode?: number }).statusCode;
      if (status && status < 500) {
        return send(reply, status, { schemas: [S_ERROR], status: String(status), scimType: status === 400 ? 'invalidSyntax' : undefined, detail: 'Ungültige Anfrage' });
      }
      req.log.error(err);
      return send(reply, 500, { schemas: [S_ERROR], status: '500', detail: 'Interner Fehler' });
    });

    scim.get(`${BASE}/ServiceProviderConfig`, async (_req, reply) =>
      send(reply, 200, {
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
        patch: { supported: true },
        bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
        filter: { supported: true, maxResults: 200 },
        changePassword: { supported: false },
        sort: { supported: false },
        etag: { supported: false },
        authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer Token', description: 'Deskwise SCIM-Token' }],
      }),
    );

    scim.get(`${BASE}/Users`, async (req, reply) => {
      const q = req.query as Record<string, string>;
      const startIndex = Math.max(1, Number(q.startIndex) || 1);
      const count = Math.min(200, Math.max(0, Number(q.count ?? 100) || 0));
      return send(reply, 200, await list(q.filter, startIndex, count));
    });

    scim.get(`${BASE}/Users/:id`, async (req, reply) => send(reply, 200, toScim(await load(userId(req)))));

    scim.post(`${BASE}/Users`, async (req, reply) => {
      const u = await createUser(fromResource(req.body as Record<string, unknown>));
      await publish({ type: 'meta' });
      return send(reply, 201, toScim(u));
    });

    scim.put(`${BASE}/Users/:id`, async (req, reply) => {
      const id = userId(req);
      await updateUser(id, fromResource(req.body as Record<string, unknown>));
      await publish({ type: 'meta' });
      return send(reply, 200, toScim(await load(id)));
    });

    scim.patch(`${BASE}/Users/:id`, async (req, reply) => {
      const id = userId(req);
      const body = req.body as Record<string, unknown>;
      if (Array.isArray(body.schemas) && !body.schemas.includes(S_PATCH)) throw new ScimError(400, 'PatchOp erwartet', 'invalidSyntax');
      await updateUser(id, fromPatch(body));
      await publish({ type: 'meta' });
      return send(reply, 200, toScim(await load(id)));
    });

    // Deskwise keeps history (bookings), so "delete" deactivates the user
    scim.delete(`${BASE}/Users/:id`, async (req, reply) => {
      const id = userId(req);
      await load(id);
      await deactivateUser(id);
      await publish({ type: 'meta' });
      return send(reply, 204);
    });

    registerGroupRoutes(scim);
  });
}

function userId(req: FastifyRequest): number {
  const id = Number((req.params as { id: string }).id);
  if (!Number.isInteger(id) || id <= 0) throw new ScimError(404, 'User nicht gefunden');
  return id;
}

// ---------------------------------------------------------------- Groups
// Entra provisions groups when "Provision Microsoft Entra ID Groups" is enabled. Deskwise stores
// them with their members so provisioning does not fail; rights still come from app roles.

type GroupRow = { id: number; external_id: string | null; display_name: string; created_at: Date };

async function loadGroup(id: number): Promise<GroupRow> {
  const [g] = await sql<GroupRow[]>`select id, external_id, display_name, created_at from scim_groups where id = ${id}`;
  if (!g) throw new ScimError(404, `Gruppe ${id} nicht gefunden`);
  return g;
}

async function toScimGroup(g: GroupRow, withMembers = true) {
  const members = withMembers
    ? await sql<{ id: number; name: string }[]>`
        select u.id, u.name from scim_group_members m join users u on u.id = m.user_id where m.group_id = ${g.id} order by u.id`
    : [];
  return {
    schemas: [S_GROUP],
    id: String(g.id),
    externalId: g.external_id ?? undefined,
    displayName: g.display_name,
    ...(withMembers ? { members: members.map((m) => ({ value: String(m.id), display: m.name })) } : {}),
    meta: { resourceType: 'Group', created: new Date(g.created_at).toISOString(), location: `${config.publicUrl}${BASE}/Groups/${g.id}` },
  };
}

/** Member references → existing user ids (unknown ids are ignored) */
function memberIds(v: unknown): number[] {
  const list = Array.isArray(v) ? v : v === null || v === undefined ? [] : [v];
  return list
    .map((m) => Number(m && typeof m === 'object' ? (m as Record<string, unknown>).value : m))
    .filter((n) => Number.isInteger(n) && n > 0);
}

async function addMembers(groupId: number, ids: number[]) {
  if (!ids.length) return;
  await sql`
    insert into scim_group_members (group_id, user_id)
    select ${groupId}, id from users where id in ${sql(ids)}
    on conflict do nothing`;
}

async function setMembers(groupId: number, ids: number[]) {
  await sql`delete from scim_group_members where group_id = ${groupId}`;
  await addMembers(groupId, ids);
}

async function removeMembers(groupId: number, ids: number[]) {
  if (ids.length) await sql`delete from scim_group_members where group_id = ${groupId} and user_id in ${sql(ids)}`;
}

async function updateGroupFields(id: number, f: { displayName?: string; externalId?: string | null }) {
  const patch: Record<string, unknown> = {};
  if (f.displayName) patch.display_name = f.displayName;
  if (f.externalId !== undefined) patch.external_id = f.externalId;
  if (!Object.keys(patch).length) return;
  try {
    await sql`update scim_groups set ${sql(patch)} where id = ${id}`;
  } catch (err) {
    if (isUniqueViolation(err)) throw new ScimError(409, 'externalId wird schon verwendet', 'uniqueness');
    throw err;
  }
}

function registerGroupRoutes(scim: FastifyInstance) {
  scim.get(`${BASE}/Groups`, async (req, reply) => {
    const q = req.query as Record<string, string>;
    const startIndex = Math.max(1, Number(q.startIndex) || 1);
    const count = Math.min(200, Math.max(0, Number(q.count ?? 100) || 0));
    let where = sql`true`;
    if (q.filter) {
      const m = /^\s*(\w+)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(q.filter);
      if (!m) throw new ScimError(400, `Filter nicht unterstützt: ${q.filter}`, 'invalidFilter');
      const attr = m[1].toLowerCase();
      const value = m[2].replace(/\\(.)/g, '$1');
      if (attr === 'displayname') where = sql`lower(display_name) = ${value.toLowerCase()}`;
      else if (attr === 'externalid') where = sql`external_id = ${value}`;
      else if (attr === 'id') where = /^\d+$/.test(value) ? sql`id = ${Number(value)}` : sql`false`;
      else throw new ScimError(400, `Filter-Attribut nicht unterstützt: ${m[1]}`, 'invalidFilter');
    }
    const withMembers = !String(q.excludedAttributes ?? '').toLowerCase().includes('members');
    const [{ total }] = await sql<{ total: number }[]>`select count(*)::int as total from scim_groups where ${where}`;
    const rows = await sql<GroupRow[]>`
      select id, external_id, display_name, created_at from scim_groups where ${where} order by id offset ${startIndex - 1} limit ${count}`;
    const Resources = await Promise.all(rows.map((g) => toScimGroup(g, withMembers)));
    return send(reply, 200, { schemas: [S_LIST], totalResults: total, startIndex, itemsPerPage: rows.length, Resources });
  });

  scim.get(`${BASE}/Groups/:id`, async (req, reply) => {
    const q = req.query as Record<string, string>;
    const withMembers = !String(q.excludedAttributes ?? '').toLowerCase().includes('members');
    return send(reply, 200, await toScimGroup(await loadGroup(userId(req)), withMembers));
  });

  scim.post(`${BASE}/Groups`, async (req, reply) => {
    const b = req.body as Record<string, unknown>;
    const displayName = str(b.displayName);
    if (!displayName) throw new ScimError(400, 'displayName fehlt', 'invalidValue');
    let id: number;
    try {
      [{ id }] = await sql<{ id: number }[]>`
        insert into scim_groups (external_id, display_name) values (${str(b.externalId) ?? null}, ${displayName}) returning id`;
    } catch (err) {
      if (isUniqueViolation(err)) throw new ScimError(409, 'Gruppe existiert bereits', 'uniqueness');
      throw err;
    }
    await addMembers(id, memberIds(b.members));
    return send(reply, 201, await toScimGroup(await loadGroup(id)));
  });

  scim.put(`${BASE}/Groups/:id`, async (req, reply) => {
    const id = userId(req);
    await loadGroup(id);
    const b = req.body as Record<string, unknown>;
    await updateGroupFields(id, { displayName: str(b.displayName), externalId: b.externalId === undefined ? undefined : (str(b.externalId) ?? null) });
    if (b.members !== undefined) await setMembers(id, memberIds(b.members));
    return send(reply, 200, await toScimGroup(await loadGroup(id)));
  });

  scim.patch(`${BASE}/Groups/:id`, async (req, reply) => {
    const id = userId(req);
    await loadGroup(id);
    const ops = (req.body as Record<string, unknown>).Operations;
    if (!Array.isArray(ops)) throw new ScimError(400, 'Operations fehlt', 'invalidSyntax');
    for (const op of ops) {
      const kind = String(op?.op ?? '').toLowerCase();
      const path = String(op?.path ?? '').trim();
      const lower = path.toLowerCase();
      if (!['add', 'replace', 'remove'].includes(kind)) throw new ScimError(400, `Unbekannte Operation ${op?.op}`, 'invalidSyntax');
      if (lower === 'members' || lower.startsWith('members[')) {
        // e.g. members[value eq "12"]
        const filtered = /members\[\s*value\s+eq\s+"([^"]+)"\s*\]/i.exec(path);
        const ids = filtered ? memberIds(filtered[1]) : memberIds(op.value);
        if (kind === 'add') await addMembers(id, ids);
        else if (kind === 'replace') await setMembers(id, ids);
        else if (ids.length) await removeMembers(id, ids);
        else await setMembers(id, []);
      } else if (lower === 'displayname') {
        await updateGroupFields(id, { displayName: str(op.value) });
      } else if (lower === 'externalid') {
        await updateGroupFields(id, { externalId: kind === 'remove' ? null : (str(op.value) ?? null) });
      } else if (!path && op.value && typeof op.value === 'object') {
        const v = op.value as Record<string, unknown>;
        await updateGroupFields(id, { displayName: str(v.displayName), externalId: v.externalId === undefined ? undefined : (str(v.externalId) ?? null) });
        if (v.members !== undefined) await (kind === 'add' ? addMembers(id, memberIds(v.members)) : setMembers(id, memberIds(v.members)));
      }
    }
    return send(reply, 200, await toScimGroup(await loadGroup(id)));
  });

  scim.delete(`${BASE}/Groups/:id`, async (req, reply) => {
    const id = userId(req);
    await loadGroup(id);
    await sql`delete from scim_groups where id = ${id}`;
    return send(reply, 204);
  });
}
