import { CURRENCIES, MAX_FILE, expired, linePrice, totals } from '../public/shared.js';
import { SERVICES, checklist } from './services.js';

const COOKIE = '__Host-intake';
const SESSION_DAYS = 30;
const MAX_JSON = 200_000;
const MAX_FILES = 300;
const MAX_PROJECT_BYTES = 3_000_000_000;

const DEFAULTS = {
  name: '', email: '', rate: 0, currency: 'AUD', taxName: 'GST', taxRate: 1000,
  deposit: 0, days: 30, terms: '', hours: {},
};

const HEADERS = {
  'content-security-policy':
    "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
};

/** The two addresses. The quote side and the content side are one app behind both. */
const sites = (env) => (env.QUOTE_ORIGIN && env.CONTENT_ORIGIN ? { quote: env.QUOTE_ORIGIN, content: env.CONTENT_ORIGIN } : null);

class Problem extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
const need = (ok, message, status = 400) => {
  if (!ok) throw new Problem(status, message);
};
const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { ...HEADERS, 'cache-control': 'no-store', ...headers } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(request, env, url);
      if (url.pathname.startsWith('/c/')) {
        const page = await env.ASSETS.fetch(new URL('/client', url));
        const headers = new Headers(page.headers);
        for (const [k, v] of Object.entries(HEADERS)) headers.set(k, v);
        return new Response(page.body, { status: page.status, headers });
      }
      return await env.ASSETS.fetch(request);
    } catch (error) {
      if (error instanceof Problem) return json({ error: error.message, ...error.extra }, error.status);
      console.error(JSON.stringify({ message: 'request failed', error: String(error?.stack || error), method: request.method }));
      return json({ error: 'Something went wrong on our side. Try again in a minute.' }, 500);
    }
  },
};

async function api(request, env, url) {
  const { method } = request;
  if (method !== 'GET') {
    // Browsers always send Origin with a change, so another site can't make one on your behalf.
    const origin = request.headers.get('origin');
    need(origin && URL.canParse(origin) && new URL(origin).host === url.host, 'This request came from another site.', 403);
  }
  const path = url.pathname.slice(5).split('/').map(decode);
  if (path[0] === 'c') return clientApi(request, env, url, path.slice(1));

  need(typeof env.OWNER_KEY === 'string' && env.OWNER_KEY.length >= 16, 'Set the OWNER_KEY secret to at least 16 characters.', 503);
  if (path[0] === 'login' && method === 'POST') return login(request, env);
  if (path[0] === 'logout' && method === 'POST') return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  need(await isOwner(request, env), 'Sign in to continue.', 401);
  return ownerApi(request, env, path);
}

function decode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    throw new Problem(404, 'Not found.');
  }
}

/* ---------- Signing in ---------- */

const bytes = (text) => new TextEncoder().encode(text);
const base64url = (buffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const cookie = (value, age) => `${COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
const newToken = () => base64url(crypto.getRandomValues(new Uint8Array(24)));

async function same(a, b) {
  const [x, y] = await Promise.all([a, b].map((t) => crypto.subtle.digest('SHA-256', bytes(t))));
  return crypto.subtle.timingSafeEqual(x, y);
}
async function sign(text, env) {
  const key = await crypto.subtle.importKey('raw', bytes(env.OWNER_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(await crypto.subtle.sign('HMAC', key, bytes(`session:${text}`)));
}
async function login(request, env) {
  const { success } = await env.LOGIN.limit({ key: request.headers.get('cf-connecting-ip') || 'local' });
  need(success, 'Too many tries. Wait a minute, then try again.', 429);
  const { key } = await body(request);
  need(typeof key === 'string' && (await same(key, env.OWNER_KEY)), 'That key isn’t right.', 401);
  const until = String(Date.now() + SESSION_DAYS * 86400e3);
  return json({ ok: true }, 200, { 'set-cookie': cookie(`${until}.${await sign(until, env)}`, SESSION_DAYS * 86400) });
}
async function isOwner(request, env) {
  if (!env.OWNER_KEY) return false;
  const found = (request.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  const [until, signature] = (found || '').slice(COOKIE.length + 1).split('.');
  if (!until || !signature || !(Number(until) > Date.now())) return false;
  return same(signature, await sign(until, env));
}

/* ---------- Reading what was sent ---------- */

async function body(request) {
  const length = Number(request.headers.get('content-length'));
  need(length > 0, 'Nothing was sent.', 411);
  need(length <= MAX_JSON, 'That’s too much text to save at once.', 413);
  try {
    const data = await request.json();
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  throw new Problem(400, 'That request couldn’t be read.');
}
function text(value, max, name, { required = false } = {}) {
  need(value === undefined || value === null || typeof value === 'string', `${name} should be text.`);
  const t = (value || '').trim();
  need(t || !required, `Add ${name}.`);
  need(t.length <= max, `Shorten ${name} to ${max.toLocaleString('en')} characters.`);
  return t;
}
function number(value, min, max, name) {
  need(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max, `Check ${name}.`);
  return value;
}
const whole = (value, min, max, name) => Math.round(number(value, min, max, name));
const hours = (value) => Math.round(number(value ?? 0, 0, 10_000, 'the hours') * 100) / 100;
function email(value) {
  const t = text(value, 200, 'the email');
  need(!t || /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(t), 'Check the email address.');
  return t;
}
function currency(value) {
  need(CURRENCIES.includes(value), 'Choose a currency from the list.');
  return value;
}

function readSettings(d) {
  return {
    name: text(d.name, 120, 'your business name', { required: true }),
    email: email(d.email),
    rate: whole(d.rate, 0, 10_000_000, 'the hourly rate'),
    currency: currency(d.currency),
    taxName: text(d.taxName, 20, 'the tax name'),
    taxRate: whole(d.taxRate, 0, 5000, 'the tax rate'),
    deposit: whole(d.deposit, 0, 100, 'the deposit'),
    days: whole(d.days, 1, 365, 'the number of days'),
    terms: text(d.terms, 10_000, 'the terms'),
    hours: Object.fromEntries(
      SERVICES.filter((s) => d.hours?.[s.id]).map((s) => [s.id, hours(d.hours[s.id])]),
    ),
  };
}

function readQuote(d, settings) {
  need(d && typeof d === 'object', 'The quote is missing.');
  need(Array.isArray(d.lines) && d.lines.length <= 60, 'A quote can have up to 60 lines.');
  const rate = whole(d.rate, 0, 10_000_000, 'the hourly rate');
  const validUntil = text(d.validUntil, 10, 'the last valid day');
  need(!validUntil || (/^\d{4}-\d\d-\d\d$/.test(validUntil) && !Number.isNaN(Date.parse(validUntil))), 'Check the last valid day.');
  const quote = {
    from: { name: settings.name, email: settings.email },
    intro: text(d.intro, 5000, 'the introduction'),
    terms: text(d.terms, 10_000, 'the terms'),
    currency: currency(d.currency),
    taxName: text(d.taxName, 20, 'the tax name') || 'Tax',
    taxRate: whole(d.taxRate, 0, 5000, 'the tax rate'),
    deposit: whole(d.deposit, 0, 100, 'the deposit'),
    validUntil,
    rate,
    lines: d.lines.map((l) => {
      need(l && typeof l === 'object', 'Check the quote lines.');
      const line = {
        service: SERVICES.some((s) => s.id === l.service) ? l.service : '',
        name: text(l.name, 200, 'a name for every line', { required: true }),
        detail: text(l.detail, 2000, 'the line description'),
        hours: hours(l.hours),
        auto: l.auto === true,
        price: 0,
      };
      line.price = line.auto ? linePrice(line, rate) : whole(l.price, -100_000_000, 100_000_000, `the price for ${line.name}`);
      return line;
    }),
  };
  need(totals(quote).total >= 0, 'The discounts add up to more than the quote.');
  return quote;
}
const readClient = (d) => ({
  client: text(d.client, 160, 'the practice name', { required: true }),
  contact: text(d.contact, 120, 'the contact name'),
  email: email(d.email),
});

/* ---------- Owner ---------- */

async function getSettings(env) {
  const row = await env.DB.prepare('SELECT data FROM settings WHERE id = 1').first();
  return { ...DEFAULTS, ...(row && JSON.parse(row.data)) };
}
async function getProject(env, id) {
  const row = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
  need(row, 'This project doesn’t exist any more.', 404);
  return { ...row, quote: JSON.parse(row.quote) };
}
async function getItems(env, projectId) {
  const [items, files] = await env.DB.batch([
    env.DB.prepare('SELECT id, section, label, help, kind, required, value, note, state, version, updated_at FROM items WHERE project_id = ? ORDER BY sort, rowid').bind(projectId),
    env.DB.prepare('SELECT id, item_id, name, size FROM files WHERE project_id = ? ORDER BY created_at, rowid').bind(projectId),
  ]);
  return items.results.map((i) => ({
    ...i,
    required: Boolean(i.required),
    files: files.results.filter((f) => f.item_id === i.id).map(({ id, name, size }) => ({ id, name, size })),
  }));
}
const getItem = async (env, projectId, id) => (await getItems(env, projectId)).find((i) => i.id === id);

async function ownerProject(env, id) {
  const { accept_id, ...project } = await getProject(env, id);
  return { project, items: project.status === 'accepted' ? await getItems(env, id) : [] };
}

/** Accepts the quote and creates the checklist together. Does nothing if the quote moved on. */
async function accept(env, project, by, version) {
  const acceptId = crypto.randomUUID();
  const now = Date.now();
  const needs = checklist(project.quote.lines.map((l) => l.service));
  const [updated] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE projects SET status = 'accepted', accepted_at = ?, accepted_by = ?, accept_id = ?, version = version + 1
       WHERE id = ? AND version = ? AND status <> 'accepted'`,
    ).bind(now, by, acceptId, project.id, version),
    ...needs.map((n, sort) =>
      env.DB.prepare(
        `INSERT INTO items (id, project_id, key, section, label, help, kind, required, sort, updated_at)
         SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ? FROM projects WHERE id = ? AND accept_id = ?`,
      ).bind(crypto.randomUUID(), n.key, n.section, n.label, n.help, n.kind, n.required ? 1 : 0, sort, now, project.id, acceptId),
    ),
  ]);
  return updated.meta.changes > 0;
}

function sendable(project) {
  need(project.quote.from.name, 'Add your business name in Settings, then save the quote again.');
  need(project.quote.lines.length, 'Add at least one line to the quote first.');
  need(totals(project.quote).total > 0, 'The quote total is zero. Add hours or a price first.');
}

async function ownerApi(request, env, [area, id, action, itemId]) {
  const { method } = request;
  const { DB } = env;

  if (area === 'home' && method === 'GET') {
    const [projects, counts] = await DB.batch([
      DB.prepare('SELECT id, client, status, quote, created_at, sent_at, seen_at, accepted_at FROM projects ORDER BY created_at DESC'),
      DB.prepare(
        `SELECT project_id, SUM(required) AS needed,
           SUM(required AND state IN ('sent', 'approved', 'none')) AS received, SUM(state IN ('sent', 'none')) AS review
         FROM items GROUP BY project_id`,
      ),
    ]);
    const byProject = new Map(counts.results.map((c) => [c.project_id, c]));
    return json({
      settings: await getSettings(env),
      sites: sites(env),
      services: SERVICES.map(({ id, name, detail, needs }) => ({ id, name, detail, needs: needs.length })),
      projects: projects.results.map(({ quote, ...p }) => {
        const q = JSON.parse(quote);
        const c = byProject.get(p.id);
        return {
          ...p, total: totals(q).total, currency: q.currency,
          needed: c?.needed || 0, received: c?.received || 0, review: c?.review || 0,
        };
      }),
    });
  }

  if (area === 'settings' && method === 'PUT') {
    const settings = readSettings(await body(request));
    await DB.prepare('INSERT INTO settings (id, data) VALUES (1, ?1) ON CONFLICT (id) DO UPDATE SET data = ?1')
      .bind(JSON.stringify(settings)).run();
    return json({ settings });
  }

  if (area === 'files' && method === 'GET') {
    return download(env, await DB.prepare('SELECT * FROM files WHERE id = ?').bind(id).first());
  }

  need(area === 'projects', 'Not found.', 404);

  if (!id && method === 'POST') {
    const d = await body(request);
    const c = readClient(d);
    const quote = readQuote(d.quote, await getSettings(env));
    const newId = crypto.randomUUID();
    await DB.prepare('INSERT INTO projects (id, token, client, contact, email, quote, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(newId, newToken(), c.client, c.contact, c.email, JSON.stringify(quote), Date.now()).run();
    return json(await ownerProject(env, newId), 201);
  }

  const project = await getProject(env, id);

  if (!action && method === 'GET') return json(await ownerProject(env, id));

  if (!action && method === 'PUT') {
    const d = await body(request);
    const c = readClient(d);
    const quote = readQuote(d.quote, await getSettings(env));
    if (project.status === 'sent') sendable({ quote });
    const r = await DB.prepare(
      `UPDATE projects SET client = ?, contact = ?, email = ?, quote = ?, version = version + 1
       WHERE id = ? AND version = ? AND status <> 'accepted'`,
    ).bind(c.client, c.contact, c.email, JSON.stringify(quote), id, whole(d.version, 1, 1e9, 'the version')).run();
    need(r.meta.changes, project.status === 'accepted'
      ? 'The client has accepted this quote, so it can’t be changed. Start a new project for extra work.'
      : 'This quote was changed somewhere else. Reload to see the latest.', 409);
    return json(await ownerProject(env, id));
  }

  if (!action && method === 'DELETE') {
    const files = await DB.prepare('SELECT id FROM files WHERE project_id = ?').bind(id).all();
    // The records go first: if clearing storage fails, a leftover file can't be reached by anyone.
    await DB.batch([
      DB.prepare('DELETE FROM files WHERE project_id = ?').bind(id),
      DB.prepare('DELETE FROM items WHERE project_id = ?').bind(id),
      DB.prepare('DELETE FROM projects WHERE id = ?').bind(id),
    ]);
    if (files.results.length) await env.FILES.delete(files.results.map((f) => `${id}/${f.id}`));
    return json({ ok: true });
  }

  if (action === 'send' && method === 'POST') {
    sendable(project);
    await DB.prepare(`UPDATE projects SET status = 'sent', sent_at = ? WHERE id = ? AND status = 'draft'`).bind(Date.now(), id).run();
    return json(await ownerProject(env, id));
  }

  if (action === 'start' && method === 'POST') {
    sendable(project);
    need(await accept(env, project, '', project.version), 'This quote was just accepted or changed. Reload to see the latest.', 409);
    return json(await ownerProject(env, id));
  }

  if (action === 'link' && method === 'POST') {
    await DB.prepare('UPDATE projects SET token = ? WHERE id = ?').bind(newToken(), id).run();
    return json(await ownerProject(env, id));
  }

  if (action === 'items') {
    need(project.status === 'accepted', 'The checklist starts once the quote is accepted.', 409);
    if (!itemId && method === 'POST') {
      const d = await body(request);
      const label = text(d.label, 200, 'what you need', { required: true });
      const help = text(d.help, 1000, 'the note');
      need(d.kind === 'text' || d.kind === 'files', 'Choose text or files.');
      await DB.prepare(
        `INSERT INTO items (id, project_id, section, label, help, kind, required, sort, updated_at)
         VALUES (?1, ?2, 'Also needed', ?3, ?4, ?5, ?6, 1000, ?7)`,
      ).bind(crypto.randomUUID(), id, label, help, d.kind, d.required === false ? 0 : 1, Date.now()).run();
      return json(await ownerProject(env, id), 201);
    }
    if (itemId && method === 'PATCH') {
      const d = await body(request);
      need(['approved', 'changes', 'sent'].includes(d.state), 'Choose what to do with this item.');
      const note = d.state === 'changes' ? text(d.note, 2000, 'what needs to change', { required: true }) : '';
      const r = await DB.prepare(
        `UPDATE items SET note = ?2, version = version + 1, state = CASE
           WHEN ?1 = 'sent' AND value = '' AND NOT EXISTS (SELECT 1 FROM files WHERE item_id = ?3) THEN 'open' ELSE ?1 END
         WHERE id = ?3 AND project_id = ?4 AND version = ?5 AND state <> 'open'`,
      ).bind(d.state, note, itemId, id, whole(d.version, 1, 1e9, 'the version')).run();
      need(r.meta.changes, 'The client changed this while you were looking. Check the new version first.', 409);
      return json(await ownerProject(env, id));
    }
    if (itemId && method === 'DELETE') {
      const files = await DB.prepare('SELECT id FROM files WHERE item_id = ? AND project_id = ?').bind(itemId, id).all();
      await DB.batch([
        DB.prepare('DELETE FROM files WHERE item_id = ? AND project_id = ?').bind(itemId, id),
        DB.prepare('DELETE FROM items WHERE id = ? AND project_id = ?').bind(itemId, id),
      ]);
      if (files.results.length) await env.FILES.delete(files.results.map((f) => `${id}/${f.id}`));
      return json(await ownerProject(env, id));
    }
  }
  throw new Problem(404, 'Not found.');
}

/* ---------- Client ---------- */

/** Only what the client should see. Hours, rate and how a price was worked out stay with the owner. */
function clientView(project, items, sites) {
  const { from, intro, terms, currency, taxName, taxRate, deposit, validUntil, lines } = project.quote;
  if (project.status === 'draft') return { status: 'draft', from, sites };
  return {
    status: project.status, sites, version: project.version, client: project.client, contact: project.contact,
    acceptedAt: project.accepted_at, acceptedBy: project.accepted_by,
    expired: project.status === 'sent' && expired(validUntil),
    quote: {
      from, intro, terms, currency, taxName, taxRate, deposit, validUntil,
      lines: lines.map(({ name, detail, price }) => ({ name, detail, price })),
    },
    items: items.map(({ updated_at, note, ...i }) => ({ ...i, note: i.state === 'changes' ? note : '' })),
  };
}

async function clientApi(request, env, url, [token, area, id, action]) {
  const { method } = request;
  const { DB } = env;
  const row = token && (await DB.prepare('SELECT * FROM projects WHERE token = ?').bind(token).first());
  need(row, 'This link doesn’t work. Ask for a new one.', 404);
  const project = { ...row, quote: JSON.parse(row.quote) };
  const show = async () => {
    const latest = await getProject(env, project.id);
    return clientView(latest, latest.status === 'accepted' ? await getItems(env, project.id) : [], sites(env));
  };

  if (!area && method === 'GET') {
    if (project.status !== 'draft' && !(await isOwner(request, env))) {
      await DB.prepare('UPDATE projects SET seen_at = ? WHERE id = ?').bind(Date.now(), project.id).run();
    }
    return json(await show());
  }

  if (area === 'accept' && method === 'POST') {
    const d = await body(request);
    const by = text(d.name, 120, 'your full name', { required: true });
    if (project.status === 'accepted') return json(await show());
    need(project.status === 'sent', 'This quote isn’t ready yet.', 409);
    need(!expired(project.quote.validUntil), 'This quote has expired. Ask for an updated one.', 409);
    if (d.version !== project.version || !(await accept(env, project, by, project.version))) {
      throw new Problem(409, 'The quote was updated while you had it open. Check it again, then accept.', { latest: await show() });
    }
    return json(await show());
  }

  need(project.status === 'accepted', 'Accept the quote first.', 409);

  if (area === 'files' && id) {
    const file = await DB.prepare('SELECT * FROM files WHERE id = ? AND project_id = ?').bind(id, project.id).first();
    need(file, 'That file isn’t here any more.', 404);
    if (method === 'GET') return download(env, file);
    if (method === 'DELETE') {
      const [removed] = await DB.batch([
        DB.prepare(`DELETE FROM files WHERE id = ? AND EXISTS (SELECT 1 FROM items WHERE id = ? AND state <> 'approved')`).bind(id, file.item_id),
        DB.prepare(
          `UPDATE items SET version = version + 1, updated_at = ?1, state = CASE
             WHEN state = 'sent' AND value = '' AND NOT EXISTS (SELECT 1 FROM files WHERE item_id = ?2) THEN 'open' ELSE state END
           WHERE id = ?2 AND state <> 'approved'`,
        ).bind(Date.now(), file.item_id),
      ]);
      need(removed.meta.changes, 'This has been approved, so it’s locked. Get in touch if it needs to change.', 409);
      await env.FILES.delete(`${project.id}/${id}`);
      return json({ item: await getItem(env, project.id, file.item_id) });
    }
  }

  if (area === 'items' && id) {
    const item = await getItem(env, project.id, id);
    need(item, 'This was removed from your list. Reload the page.', 404);
    need(item.state !== 'approved', 'This has been approved, so it’s locked. Get in touch if it needs to change.', 409);

    if (!action && method === 'PUT') {
      const d = await body(request);
      const version = whole(d.version, 1, 1e9, 'the version');
      let r;
      if (typeof d.none === 'boolean') {
        r = await DB.prepare(
          `UPDATE items SET state = ?1, version = version + 1, updated_at = ?2
           WHERE id = ?3 AND version = ?4 AND value = '' AND state <> 'approved' AND NOT EXISTS (SELECT 1 FROM files WHERE item_id = ?3)`,
        ).bind(d.none ? 'none' : 'open', Date.now(), id, version).run();
      } else {
        const value = text(d.value, 20_000, 'this answer');
        r = await DB.prepare(
          `UPDATE items SET value = ?1, version = version + 1, updated_at = ?2,
             state = CASE WHEN ?1 = '' AND NOT EXISTS (SELECT 1 FROM files WHERE item_id = ?3) THEN 'open' ELSE 'sent' END
           WHERE id = ?3 AND version = ?4 AND state <> 'approved'`,
        ).bind(value, Date.now(), id, version).run();
      }
      const latest = await getItem(env, project.id, id);
      if (!r.meta.changes) throw new Problem(409, 'Someone else changed this while you had it open.', { item: latest });
      return json({ item: latest });
    }
    if (action === 'files' && method === 'POST') return upload(request, env, url, project, id);
  }
  throw new Problem(404, 'Not found.');
}

/* ---------- Files ---------- */

async function upload(request, env, url, project, itemId) {
  const { DB, FILES } = env;
  const name = text(url.searchParams.get('name'), 200, 'the file name', { required: true }).replace(/[\u0000-\u001f\u007f/\\]/g, '_');
  const size = Number(request.headers.get('content-length'));
  need(size > 0 && request.body, `${name} is empty.`);
  need(size <= MAX_FILE, `${name} is over 95 MB. Send a link to it instead.`, 413);
  const used = await DB.prepare('SELECT COUNT(*) AS files, COALESCE(SUM(size), 0) AS size FROM files WHERE project_id = ?').bind(project.id).first();
  need(used.files < MAX_FILES && used.size + size <= MAX_PROJECT_BYTES, 'This project is out of space. Get in touch and we’ll sort it out.', 413);

  const id = crypto.randomUUID();
  const key = `${project.id}/${id}`;
  await FILES.put(key, request.body);
  let saved = false;
  try {
    const [added] = await DB.batch([
      DB.prepare(
        `INSERT INTO files (id, project_id, item_id, name, size, created_at)
         SELECT ?, project_id, id, ?, ?, ? FROM items WHERE id = ? AND state <> 'approved'`,
      ).bind(id, name, size, Date.now(), itemId),
      DB.prepare(`UPDATE items SET state = 'sent', version = version + 1, updated_at = ? WHERE id = ? AND state <> 'approved'`).bind(Date.now(), itemId),
    ]);
    saved = added.meta.changes > 0;
  } finally {
    if (!saved) await FILES.delete(key);
  }
  need(saved, 'This has been approved or removed, so nothing was added.', 409);
  return json({ item: await getItem(env, project.id, itemId) }, 201);
}

/** Always a download, never shown in the page, so an uploaded file can't run as part of this site. */
async function download(env, file) {
  need(file, 'That file isn’t here any more.', 404);
  const object = await env.FILES.get(`${file.project_id}/${file.id}`);
  need(object, 'That file is missing from storage.', 404);
  const plain = file.name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const full = encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(object.body, {
    headers: {
      ...HEADERS,
      'content-security-policy': "default-src 'none'; sandbox",
      'content-type': 'application/octet-stream',
      'content-length': String(object.size),
      'content-disposition': `attachment; filename="${plain}"; filename*=UTF-8''${full}`,
      'cache-control': 'private, no-store',
    },
  });
}
