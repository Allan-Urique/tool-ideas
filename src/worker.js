// Tool Ideas: a Cloudflare Worker serving the site's API, backed by a D1 (SQLite) database.
// The pages in /public are served as static assets; only /api/* and /unwatch/* reach this code.
import { ensureSchema } from './schema.js';
import { channels, commentAdded, statusChanged, watchStarted } from './notify.js';

const STATUSES = ['Idea', 'Planned', 'In progress', 'Testing', 'Released', "Won't build"];

// ---------- helpers ----------
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const err = (status, error) => json({ error }, status);
const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function isAdmin(req, env) {
  const key = req.headers.get('x-admin-key') || '';
  if (!env.ADMIN_KEY || !key) return false;
  const a = new TextEncoder().encode(key);
  const b = new TextEncoder().encode(env.ADMIN_KEY);
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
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

const IDEA_SELECT = `
  SELECT i.*,
    (SELECT COUNT(*) FROM comments c WHERE c.idea_id = i.id) AS comment_count,
    (SELECT COUNT(*) FROM watchers w WHERE w.idea_id = i.id) AS watcher_count
  FROM ideas i`;

const shape = (row) => row && { ...row, pinned: !!row.pinned };
const getIdea = async (db, id) => shape(await db.prepare(`${IDEA_SELECT} WHERE i.id = ?`).bind(id).first());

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
  const admin = isAdmin(req, env);
  const later = (p) => ctx.waitUntil(p.catch((e) => console.error('notify failed', e)));
  let m;

  if (path === '/api/config' && method === 'GET') {
    return json({ statuses: STATUSES, admin, channels: channels(env) });
  }

  if (path === '/api/ideas' && method === 'GET') {
    const { results } = await db.prepare(`${IDEA_SELECT} ORDER BY i.pinned DESC, i.position ASC, i.id DESC`).all();
    return json(results.map(shape));
  }

  if (path === '/api/ideas' && method === 'POST') {
    const b = await body(req);
    const title = clean(b.title, 120);
    if (!title) return err(400, 'Give the idea a title');
    // New ideas go to the top of the unpinned list.
    const { p } = await db.prepare('SELECT COALESCE(MIN(position), 0) AS p FROM ideas WHERE pinned = 0').first();
    const row = await db
      .prepare('INSERT INTO ideas (title, description, author, position) VALUES (?, ?, ?, ?) RETURNING id')
      .bind(title, clean(b.description, 4000), clean(b.author, 60) || 'Anonymous', p - 1)
      .first();
    return json(await getIdea(db, row.id), 201);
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
    const idea = await getIdea(db, id);
    if (!idea) return err(404, 'Not found');

    // Owner-only: edit fields, link repo, delete.
    if (!sub && method === 'PATCH') {
      if (!admin) return err(403, 'Owner key required');
      const b = await body(req);
      const sets = [];
      const vals = [];
      if ('title' in b) sets.push('title = ?'), vals.push(clean(b.title, 120) || idea.title);
      if ('description' in b) sets.push('description = ?'), vals.push(clean(b.description, 4000));
      if ('repo' in b) {
        const repo = parseRepo(b.repo);
        if (repo === null) return err(400, 'Use owner/repo or a github.com link');
        sets.push('repo = ?'), vals.push(repo);
      }
      if (sets.length) await db.prepare(`UPDATE ideas SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
      return json(await getIdea(db, id));
    }

    if (!sub && method === 'DELETE') {
      if (!admin) return err(403, 'Owner key required');
      await db.batch([
        db.prepare('DELETE FROM comments WHERE idea_id = ?').bind(id),
        db.prepare('DELETE FROM watchers WHERE idea_id = ?').bind(id),
        db.prepare('DELETE FROM ideas WHERE id = ?').bind(id),
      ]);
      return new Response(null, { status: 204 });
    }

    if (sub === 'status' && method === 'POST') {
      if (!admin) return err(403, 'Owner key required');
      const b = await body(req);
      if (!STATUSES.includes(b.status)) return err(400, 'Unknown status');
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
      return json(await getIdea(db, id));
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
      return json(await getIdea(db, id));
    }

    if (sub === 'comments' && method === 'GET') {
      const { results } = await db.prepare('SELECT * FROM comments WHERE idea_id = ? ORDER BY id').bind(id).all();
      return json(results);
    }

    if (sub === 'comments' && method === 'POST') {
      const b = await body(req);
      const text = clean(b.body, 4000);
      if (!text) return err(400, 'Write something first');
      const comment = await db
        .prepare('INSERT INTO comments (idea_id, author, body) VALUES (?, ?, ?) RETURNING *')
        .bind(id, clean(b.author, 60) || 'Anonymous', text)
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
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err(400, 'That email looks wrong');
      if (whatsapp && !/^\+\d{8,15}$/.test(whatsapp)) return err(400, 'Use the full number with country code, like +5511999998888');
      if (whatsapp && !waKey) return err(400, 'Add the CallMeBot key you got on WhatsApp');
      if (!email && !whatsapp) return err(400, 'Add an email or a WhatsApp number');
      const w = { name, email, whatsapp, whatsapp_key: whatsapp ? waKey : '', token: token() };
      await db
        .prepare('INSERT INTO watchers (idea_id, name, email, whatsapp, whatsapp_key, token) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, w.name, w.email, w.whatsapp, w.whatsapp_key, w.token)
        .run();
      later(watchStarted(env, req, idea, w));
      return json({ token: w.token }, 201);
    }
  }

  if ((m = path.match(/^\/api\/watch\/(\w+)$/)) && method === 'DELETE') {
    const r = await db.prepare('DELETE FROM watchers WHERE token = ?').bind(m[1]).run();
    return json({ removed: r.meta.changes > 0 });
  }

  // One-click unsubscribe link from notifications.
  if ((m = path.match(/^\/unwatch\/(\w+)$/)) && method === 'GET') {
    const r = await db.prepare('DELETE FROM watchers WHERE token = ?').bind(m[1]).run();
    const msg = r.meta.changes > 0 ? 'You stopped watching this idea.' : 'You were already not watching this idea.';
    return new Response(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Tool Ideas</title>
      <body style="font-family:system-ui;padding:3rem;text-align:center"><h2>${msg}</h2><p><a href="/">Back to the ideas</a></p></body>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } }
    );
  }

  return err(404, 'Not found');
}

export default {
  async fetch(req, env, ctx) {
    const path = new URL(req.url).pathname;
    if (!path.startsWith('/api/') && !path.startsWith('/unwatch/')) return env.ASSETS.fetch(req);
    try {
      await ensureSchema(env.DB);
      return await handle(req, env, ctx);
    } catch (e) {
      console.error(e);
      return err(500, 'Something went wrong');
    }
  },
};
