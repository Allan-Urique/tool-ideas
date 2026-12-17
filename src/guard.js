// Free spam protection, with nothing to set up:
// - a hidden "website" field that people never see but bots fill in,
// - a minimum time between opening the form and sending it,
// - a cap on how much one visitor can post per hour,
// - a cap on links per post.
// If TURNSTILE_SITE_KEY and TURNSTILE_SECRET are set, new ideas also need Cloudflare Turnstile (free).

const LIMITS = { idea: 5, comment: 20, vote: 120 }; // per visitor, per hour
const MIN_MS = { idea: 2500, comment: 1500 };
const MAX_LINKS = 3;

async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Visitors are counted by a hash of their IP address; the address itself is never stored.
async function visitorKey(req, env) {
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  return (await sha256(`${env.ADMIN_KEY || 'tool-ideas'}:${ip}`)).slice(0, 32);
}

async function verifyTurnstile(env, req, token) {
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token || '');
  const ip = req.headers.get('cf-connecting-ip');
  if (ip) form.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const j = await r.json().catch(() => ({}));
  return !!j.success;
}

export function turnstileSiteKey(env) {
  return env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET ? env.TURNSTILE_SITE_KEY : '';
}

// Returns an error key from i18n, or '' when the request looks fine.
export async function check(kind, req, env, body, texts = []) {
  if (kind !== 'vote') {
    if (typeof body.website === 'string' && body.website.trim()) return 'err.spam';
    if (Number(body.elapsed) < MIN_MS[kind]) return 'err.tooFast';
    const links = texts.join(' ').match(/https?:\/\/|www\./gi) || [];
    if (links.length > MAX_LINKS) return 'err.links';
  }
  if (kind === 'idea' && turnstileSiteKey(env) && !(await verifyTurnstile(env, req, body.turnstile))) return 'err.captcha';

  const db = env.DB;
  const key = `${kind}:${await visitorKey(req, env)}`;
  const now = Date.now();
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM hits WHERE key = ? AND at > ?').bind(key, now - 3600_000).first();
  if (n >= LIMITS[kind]) return 'err.rate';
  await db.batch([
    db.prepare('INSERT INTO hits (key, at) VALUES (?, ?)').bind(key, now),
    // Forget anything older than a day.
    db.prepare('DELETE FROM hits WHERE at < ?').bind(now - 86400_000),
  ]);
  return '';
}
