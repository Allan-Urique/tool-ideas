// Idea Vault: a Cloudflare Worker serving the site's API, backed by a D1 (SQLite) database.
// The pages in /public are served as static assets; only /api/* and /unwatch/* reach this code.
import { ensureSchema } from './schema.js';
import { langOf, t } from './i18n.js';
import { check, turnstileSiteKey } from './guard.js';
import { channels, commentAdded, statusChanged, watchStarted } from './notify.js';

const STATUSES = ['Idea', 'Planned', 'In progress', 'Testing', 'Released', "Won't build"];

// ---------- helpers ----------
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const err = (lang, status, key) => json({ error: t(lang, key) }, status);
const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// The page sends the key URL-encoded, so keys with accents or symbols survive the trip in a header.
function decodeKey(v) {
  try {
    return decodeURIComponent(v || '').trim();
  } catch {
    return String(v || '').trim();
  }
}

function isAdmin(req, env) {
  const key = decodeKey(req.headers.get('x-admin-key'));
  const real = String(env.ADMIN_KEY || '').trim();
  if (!real || !key) return false;
  const a = new TextEncoder().encode(key);
  const b = new TextEncoder().encode(real);
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}

// A "get it here" link: only http(s) addresses are allowed. Returns the clean URL, '' for empty, or null if invalid.
// (A bare "example.com/page" is accepted and gets https:// added.)
function parseLink(input) {
  const s = clean(input, 500);
  if (!s) return '';
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/]+:\d+(\/|$)/.test(s) ? s : `https://${s}`);
    if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) return null;
    return u.href;
  } catch {
    return null;
  }
}

// Accepts "owner/repo" or a github.com link; returns "owner/repo", '' for empty, or null if invalid.
function parseRepo(input) {
  const s = clean(input, 200).replace(/\.git$/, '').replace(/\/+$/, '');
  if (!s) return '';
  const m =
    s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)/i) || s.match(/^([\w.-]+)\/([\w.-]+)$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

const token = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

// The first bound value is the visitor's voter id, so each idea says whether they voted for it.
const IDEA_SELECT = `
  SELECT i.*,
    (SELECT COUNT(*) FROM comments c WHERE c.idea_id = i.id) AS comment_count,
    (SELECT COUNT(*) FROM watchers w WHERE w.idea_id = i.id) AS watcher_count,
    (SELECT COUNT(*) FROM votes v WHERE v.idea_id = i.id) AS vote_count,
    EXISTS (SELECT 1 FROM votes v WHERE v.idea_id = i.id AND v.voter = ?) AS voted
  FROM ideas i`;

const shape = (row) => row && { ...row, pinned: !!row.pinned, voted: !!row.voted };
const voterOf = (req) => (/^[a-f0-9]{16,64}$/.test(req.headers.get('x-voter') || '') ? req.headers.get('x-voter') : '');
const getIdea = async (db, id, voter = '') => shape(await db.prepare(`${IDEA_SELECT} WHERE i.id = ?`).bind(voter, id).first());

async function body(req) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

// ---------- routes ----------
async function handle(req, env, ctx) {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;
  const db = env.DB;
  const L = langOf(req);
  const fail = (status, key) => err(L, status, key);
  const voter = voterOf(req);
  const admin = isAdmin(req, env);
  const later = (p) => ctx.waitUntil(p.catch((e) => console.error('notify failed', e)));
  let m;

  if (path === '/api/config' && method === 'GET') {
    return json({ statuses: STATUSES, admin, channels: channels(env), turnstile: turnstileSiteKey(env) });
  }

  // Quick check that the database and owner key are set up. Shows no secrets.
  if (path === '/api/health' && method === 'GET') {
    const { n } = await db.prepare('SELECT COUNT(*) AS n FROM ideas').first();
    return json({ ok: true, database: true, ideas: n, ownerKeySet: !!String(env.ADMIN_KEY || '').trim(), email: channels(env).email });
  }

  if (path === '/api/ideas' && method === 'GET') {
    const { results } = await db.prepare(`${IDEA_SELECT} ORDER BY i.pinned DESC, i.position ASC, i.id DESC`).bind(voter).all();
    return json(results.map(shape));
  }

  if (path === '/api/ideas' && method === 'POST') {
    const b = await body(req);
    const title = clean(b.title, 120);
    if (!title) return fail(400, 'err.title');
    // Only the owner can attach a link, so visitors can't put their own links on the site's buttons.
    const link = admin ? parseLink(b.link) : '';
    if (link === null) return fail(400, 'err.link');
    const spam = admin ? '' : await check('idea', req, env, b, [title, b.description || '']);
    if (spam) return fail(429, spam);
    // New ideas go to the top of the unpinned list.
    const { p } = await db.prepare('SELECT COALESCE(MIN(position), 0) AS p FROM ideas WHERE pinned = 0').first();
    const row = await db
      .prepare('INSERT INTO ideas (title, description, author, link, position) VALUES (?, ?, ?, ?, ?) RETURNING id')
      .bind(title, clean(b.description, 4000), clean(b.author, 60) || 'Anonymous', link, p - 1)
      .first();
    return json(await getIdea(db, row.id, voter), 201);
  }

  if (path === '/api/reorder' && method === 'POST') {
    const b = await body(req);
    const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter(Number.isInteger).slice(0, 2000) : [];
    if (ids.length) await db.batch(ids.map((id, i) => db.prepare('UPDATE ideas SET position = ? WHERE id = ?').bind(i, id)));
    return json({ ok: true });
  }

  if ((m = path.match(/^\/api\/ideas\/(\d+)(?:\/(\w+))?$/))) {
    const id = Number(m[1]);
    const sub = m[2] || '';
    const idea = await getIdea(db, id, voter);
    if (!idea) return fail(404, 'err.notFound');

    // Owner-only: edit fields, link repo, delete.
    if (!sub && method === 'PATCH') {
      if (!admin) return fail(403, 'err.owner');
      const b = await body(req);
      const sets = [];
      const vals = [];
      if ('title' in b) sets.push('title = ?'), vals.push(clean(b.title, 120) || idea.title);
      if ('description' in b) sets.push('description = ?'), vals.push(clean(b.description, 4000));
      if ('author' in b) sets.push('author = ?'), vals.push(clean(b.author, 60) || 'Anonymous');
      if ('link' in b) {
        const link = parseLink(b.link);
        if (link === null) return fail(400, 'err.link');
        sets.push('link = ?'), vals.push(link);
      }
      if ('repo' in b) {
        const repo = parseRepo(b.repo);
        if (repo === null) return fail(400, 'err.repo');
        sets.push('repo = ?'), vals.push(repo);
      }
      if (sets.length) await db.prepare(`UPDATE ideas SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
      return json(await getIdea(db, id, voter));
    }

    if (!sub && method === 'DELETE') {
      if (!admin) return fail(403, 'err.owner');
      await db.batch([
        db.prepare('DELETE FROM comments WHERE idea_id = ?').bind(id),
        db.prepare('DELETE FROM watchers WHERE idea_id = ?').bind(id),
        db.prepare('DELETE FROM votes WHERE idea_id = ?').bind(id),
        db.prepare('DELETE FROM ideas WHERE id = ?').bind(id),
      ]);
      return new Response(null, { status: 204 });
    }

    if (sub === 'status' && method === 'POST') {
      if (!admin) return fail(403, 'err.owner');
      const b = await body(req);
      if (!STATUSES.includes(b.status)) return fail(400, 'err.status');
      const note = clean(b.note, 1000);
      if (b.status !== idea.status) {
        await db.batch([
          db.prepare('UPDATE ideas SET status = ? WHERE id = ?').bind(b.status, id),
          db
            .prepare("INSERT INTO comments (idea_id, author, body, kind) VALUES (?, 'Owner', ?, 'status')")
            .bind(id, `Status changed from "${idea.status}" to "${b.status}"${note ? `: ${note}` : ''}`),
        ]);
        later(statusChanged(env, req, { ...idea, status: b.status }, idea.status, note));
      }
      return json(await getIdea(db, id, voter));
    }

    // Anyone can pin and reorder, as requested.
    if (sub === 'pin' && method === 'POST') {
      const pinned = (await body(req)).pinned ? 1 : 0;
      const { p } = await db
        .prepare(`SELECT COALESCE(${pinned ? 'MAX' : 'MIN'}(position), 0) AS p FROM ideas WHERE pinned = ?`)
        .bind(pinned)
        .first();
      // Pinning adds to the bottom of the pinned group; unpinning puts it at the top of the rest.
      await db.prepare('UPDATE ideas SET pinned = ?, position = ? WHERE id = ?').bind(pinned, pinned ? p + 1 : p - 1, id).run();
      return json(await getIdea(db, id, voter));
    }

    // Upvotes: one per visitor (by the random id their browser keeps), toggled on and off.
    if (sub === 'vote' && method === 'POST') {
      if (!voter) return fail(400, 'err.voter');
      const spam = await check('vote', req, env, {});
      if (spam) return fail(429, spam);
      const up = !!(await body(req)).up;
      await db
        .prepare(up ? 'INSERT OR IGNORE INTO votes (idea_id, voter) VALUES (?, ?)' : 'DELETE FROM votes WHERE idea_id = ? AND voter = ?')
        .bind(id, voter)
        .run();
      return json(await getIdea(db, id, voter));
    }

    if (sub === 'comments' && method === 'GET') {
      const { results } = await db.prepare('SELECT * FROM comments WHERE idea_id = ? ORDER BY id').bind(id).all();
      return json(results);
    }

    if (sub === 'comments' && method === 'POST') {
      const b = await body(req);
      const text = clean(b.body, 4000);
      if (!text) return fail(400, 'err.empty');
      const spam = admin ? '' : await check('comment', req, env, b, [text]);
      if (spam) return fail(429, spam);
      const comment = await db
        // is_owner is set here, from the owner key, never from what the page sends.
        .prepare('INSERT INTO comments (idea_id, author, body, is_owner) VALUES (?, ?, ?, ?) RETURNING *')
        .bind(id, clean(b.author, 60) || 'Anonymous', text, admin ? 1 : 0)
        .first();
      later(commentAdded(env, req, idea, comment, clean(b.watchToken, 64)));
      return json(comment, 201);
    }

    if (sub === 'watch' && method === 'POST') {
      const b = await body(req);
      const name = clean(b.name, 60);
      const email = clean(b.email, 200).toLowerCase();
      const whatsapp = clean(b.whatsapp, 30).replace(/[^\d+]/g, '');
      const waKey = clean(b.whatsappKey, 40);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, 'err.email');
      if (whatsapp && !/^\+\d{8,15}$/.test(whatsapp)) return fail(400, 'err.phone');
      if (whatsapp && !waKey) return fail(400, 'err.waKey');
      if (!email && !whatsapp) return fail(400, 'err.contact');
      const w = { name, email, whatsapp, whatsapp_key: whatsapp ? waKey : '', token: token(), lang: L };
      await db
        .prepare('INSERT INTO watchers (idea_id, name, email, whatsapp, whatsapp_key, token, lang) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(id, w.name, w.email, w.whatsapp, w.whatsapp_key, w.token, w.lang)
        .run();
      later(watchStarted(env, req, idea, w));
      return json({ token: w.token }, 201);
    }
  }

  // Owner-only: edit or delete any comment.
  if ((m = path.match(/^\/api\/comments\/(\d+)$/)) && (method === 'PATCH' || method === 'DELETE')) {
    if (!admin) return fail(403, 'err.owner');
    const cid = Number(m[1]);
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM comments WHERE id = ?').bind(cid).run();
      return new Response(null, { status: 204 });
    }
    const b = await body(req);
    const sets = [];
    const vals = [];
    if ('body' in b) {
      const text = clean(b.body, 4000);
      if (!text) return fail(400, 'err.empty');
      sets.push('body = ?'), vals.push(text);
    }
    // Lets the owner mark comments they wrote before the badge existed.
    if ('is_owner' in b) sets.push('is_owner = ?'), vals.push(b.is_owner ? 1 : 0);
    if (!sets.length) return fail(400, 'err.empty');
    const c = await db.prepare(`UPDATE comments SET ${sets.join(', ')} WHERE id = ? RETURNING *`).bind(...vals, cid).first();
    return c ? json(c) : fail(404, 'err.notFound');
  }

  if ((m = path.match(/^\/api\/watch\/(\w+)$/)) && method === 'DELETE') {
    const r = await db.prepare('DELETE FROM watchers WHERE token = ?').bind(m[1]).run();
    return json({ removed: r.meta.changes > 0 });
  }

  // One-click unsubscribe link from notifications.
  if ((m = path.match(/^\/unwatch\/(\w+)$/)) && method === 'GET') {
    const r = await db.prepare('DELETE FROM watchers WHERE token = ?').bind(m[1]).run();
    const msg = t(L, r.meta.changes > 0 ? 'unwatch.done' : 'unwatch.none');
    return new Response(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Idea Vault</title>
      <body style="font-family:system-ui;padding:3rem;text-align:center"><h2>${msg}</h2><p><a href="/">${t(L, 'unwatch.back')}</a></p></body>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } }
    );
  }

  return fail(404, 'err.notFound');
}

export default {
  async fetch(req, env, ctx) {
    const path = new URL(req.url).pathname;
    if (!path.startsWith('/api/') && !path.startsWith('/unwatch/')) return env.ASSETS.fetch(req);
    if (!env.DB) return json({ ok: false, error: 'The DB database binding is missing. See README: Troubleshooting.' }, 500);
    try {
      await ensureSchema(env.DB);
      return await handle(req, env, ctx);
    } catch (e) {
      console.error(e);
      return err(langOf(req), 500, 'err.server');
    }
  },
};
