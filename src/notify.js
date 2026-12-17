// Free notification channels:
// - Email through Brevo's API (free plan: 300 emails a day). Needs BREVO_API_KEY and MAIL_FROM.
// - WhatsApp through CallMeBot (free for personal use). Each watcher gets their own key by
//   messaging CallMeBot once, and enters it when they start watching.

import { t } from './i18n.js';

// Shown as the email sender's name and at the start of WhatsApp messages (which come from a shared bot).
const SITE_NAME = 'Idea Vault';

export function channels(env) {
  return { email: !!(env.BREVO_API_KEY && env.MAIL_FROM), whatsapp: true };
}

async function sendEmail(env, to, subject, text) {
  if (!to || !env.BREVO_API_KEY || !env.MAIL_FROM) return;
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: env.MAIL_FROM, name: env.MAIL_FROM_NAME || SITE_NAME },
      to: [{ email: to }],
      subject,
      textContent: text,
    }),
  });
  if (!r.ok) console.error('Email failed', r.status, await r.text());
}

async function sendWhatsApp(phone, key, text) {
  if (!phone || !key) return;
  const url = new URL('https://api.callmebot.com/whatsapp.php');
  url.searchParams.set('phone', phone);
  url.searchParams.set('apikey', key);
  url.searchParams.set('text', `${SITE_NAME}: ${text}`.slice(0, 1000));
  const r = await fetch(url);
  if (!r.ok) console.error('WhatsApp failed', r.status, await r.text());
}

const base = (req) => new URL(req.url).origin;
const link = (req, idea) => `${base(req)}/#idea-${idea.id}`;

// Each watcher gets messages in the language they used when they started watching.
function deliver(env, req, w, make) {
  const { subject, text } = make(w.lang === 'pt' ? 'pt' : 'en');
  const full = `${text}\n\n${t(w.lang, 'n.stop')}: ${base(req)}/unwatch/${w.token}`;
  return Promise.allSettled([sendEmail(env, w.email, subject, full), sendWhatsApp(w.whatsapp, w.whatsapp_key, full)]).then((rs) =>
    rs.forEach((r) => r.status === 'rejected' && console.error('Notification failed', r.reason))
  );
}

async function toWatchers(env, req, idea, make, skipToken) {
  const { results } = await env.DB.prepare('SELECT * FROM watchers WHERE idea_id = ?').bind(idea.id).all();
  await Promise.all(results.filter((w) => w.token !== skipToken).map((w) => deliver(env, req, w, make)));
}

export function commentAdded(env, req, idea, comment, skipToken) {
  return toWatchers(env, req, idea, (l) => ({
    subject: t(l, 'n.commentSubject', { title: idea.title }),
    text: `${t(l, 'n.comment', { author: comment.author, title: idea.title, body: comment.body })}\n\n${link(req, idea)}`,
  }), skipToken);
}

export function statusChanged(env, req, idea, oldStatus, note) {
  return toWatchers(env, req, idea, (l) => {
    const st = (s) => t(l, `status.${s}`);
    return {
      subject: t(l, 'n.statusSubject', { title: idea.title, status: st(idea.status) }),
      text: `${t(l, 'n.status', { title: idea.title, from: st(oldStatus), to: st(idea.status) })}${note ? `\n\n${note}` : ''}\n\n${link(req, idea)}`,
    };
  });
}

export function watchStarted(env, req, idea, w) {
  return deliver(env, req, w, (l) => ({
    subject: t(l, 'n.watchSubject', { title: idea.title }),
    text: `${t(l, 'n.watch', { title: idea.title })}\n\n${link(req, idea)}`,
  }));
}
