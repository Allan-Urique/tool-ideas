// Front end for Idea Vault. Plain JS, no build step.
const $ = (sel, el = document) => el.querySelector(sel);
const who = (name) => (name === 'Anonymous' ? t('anon') : name);
const store = {
  get name() { return localStorage.getItem('name') || ''; },
  set name(v) { v.trim() ? localStorage.setItem('name', v.trim()) : localStorage.removeItem('name'); },
  get key() { return localStorage.getItem('ownerKey') || ''; },
  set key(v) { v ? localStorage.setItem('ownerKey', v) : localStorage.removeItem('ownerKey'); },
  // A random id for this browser, so each visitor gets one upvote per idea.
  get voter() {
    let v = localStorage.getItem('voter');
    if (!v) {
      v = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('voter', v);
    }
    return v;
  },
  get filter() { return localStorage.getItem('filter') || 'all'; },
  set filter(v) { localStorage.setItem('filter', v); },
  get sort() { return localStorage.getItem('sort') || 'custom'; },
  set sort(v) { localStorage.setItem('sort', v); },
  watches() { return JSON.parse(localStorage.getItem('watches') || '{}'); },
  setWatch(id, token) {
    const w = store.watches();
    token ? (w[id] = token) : delete w[id];
    localStorage.setItem('watches', JSON.stringify(w));
  },
};

let config = { statuses: [], admin: false, channels: {} };
let ideas = [];
const open = new Set();
const releases = new Map();
const seenComments = new Set(); // comment ids already shown, so the owner animation plays only once each

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'x-lang': lang, 'x-voter': store.voter, ...(store.key ? { 'x-admin-key': encodeURIComponent(store.key.trim()) } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function ago(sqlDate) {
  const d = new Date(sqlDate.replace(' ', 'T') + 'Z');
  const s = (Date.now() - d) / 1000;
  if (s < 60) return t('time.now');
  if (s < 3600) return t('time.m', { n: Math.floor(s / 60) });
  if (s < 86400) return t('time.h', { n: Math.floor(s / 3600) });
  if (s < 86400 * 30) return t('time.d', { n: Math.floor(s / 86400) });
  return d.toLocaleDateString(lang === 'pt' ? 'pt-BR' : 'en');
}

// ---------- rendering ----------
function visibleIdeas() {
  let list = store.filter === 'all' ? ideas : ideas.filter((i) => i.status === store.filter);
  if (store.sort === 'votes') list = [...list].sort((a, b) => b.vote_count - a.vote_count || a.position - b.position);
  if (store.sort === 'new') list = [...list].sort((a, b) => b.id - a.id);
  return list;
}

// Drag to reorder only makes sense when every idea is shown in your own order.
const canDrag = () => store.filter === 'all' && store.sort === 'custom';

function renderFilter() {
  const box = $('#status-filter');
  const counts = Object.fromEntries(config.statuses.map((s) => [s, ideas.filter((i) => i.status === s).length]));
  // Show only statuses that have ideas, plus the one currently picked.
  const shown = config.statuses.filter((s) => counts[s] > 0 || s === store.filter);
  box.replaceChildren(...['all', ...shown].map((s) => {
    const b = document.createElement('button');
    b.className = 'chip';
    b.dataset.s = s;
    b.setAttribute('aria-pressed', String(store.filter === s));
    b.append(s === 'all' ? t('filter.all') : t(`status.${s}`));
    const n = Object.assign(document.createElement('span'), { className: 'n', textContent: s === 'all' ? ideas.length : counts[s] });
    b.append(n);
    b.onclick = () => { store.filter = s; render(); };
    return b;
  }));
  box.title = t('filter.label');
  $('#sort').value = store.sort;
}

function render() {
  renderFilter();
  const list = visibleIdeas();
  const pinned = list.filter((i) => i.pinned);
  const rest = list.filter((i) => !i.pinned);
  $('#pinned-section').hidden = pinned.length === 0;
  $('#all-heading').textContent = t(pinned.length ? 'list.rest' : 'list.ideas');
  $('#empty').hidden = list.length > 0;
  $('#empty').textContent = t(ideas.length ? 'list.noMatch' : 'list.empty');
  const drag = canDrag();
  $('#drag-off').hidden = drag || ideas.length < 2;
  $('#view-ideas').classList.toggle('no-drag', !drag);
  sortables.forEach((x) => x.option('disabled', !drag));
  fill($('#pinned-list'), pinned);
  fill($('#idea-list'), rest);
  $('#owner-btn').textContent = t(config.admin ? 'owner.logout' : 'owner.login');
}

function fill(list, items) {
  list.replaceChildren(...items.map(card));
}

function card(idea) {
  const el = $('#idea-tpl').content.firstElementChild.cloneNode(true);
  el.dataset.id = idea.id;
  el.id = `idea-${idea.id}`;
  translatePage(el);
  $('.title', el).textContent = idea.title;
  $('.meta', el).textContent = `${t('card.by', { author: who(idea.author) })} · ${ago(idea.created_at)} · ${idea.comment_count === 1 ? t('card.comment1') : t('card.comments', { n: idea.comment_count })}`;

  // Status: a dropdown for the owner, a badge for everyone else.
  const wrap = $('.status-wrap', el);
  if (config.admin) {
    const sel = document.createElement('select');
    sel.className = 'status';
    sel.title = t('card.changeStatus');
    for (const s of config.statuses) sel.add(new Option(t(`status.${s}`), s, false, s === idea.status));
    sel.dataset.s = idea.status;
    sel.onchange = async () => {
      try { await api(`/api/ideas/${idea.id}/status`, { method: 'POST', body: { status: sel.value } }); await load(); }
      catch (e) { alert(e.message); }
    };
    wrap.append(sel);
  } else {
    const b = document.createElement('span');
    b.className = 'status';
    b.dataset.s = idea.status;
    b.textContent = t(`status.${idea.status}`);
    wrap.append(b);
  }

  // "Get it here": a standout button, shown whenever the owner has set a link.
  const get = $('.get', el);
  const host = webHost(idea.link);
  if (host) {
    get.href = idea.link;
    get.target = '_blank';
    get.rel = 'noopener noreferrer';
    get.title = t('get.title', { host });
    get.textContent = `${t('get.button')} ↗`;
    get.hidden = false;
    el.classList.add('has-link');
  }

  // Download: only shows once the linked repo has a release.
  const dl = $('.download', el);
  if (idea.repo) showRelease(idea, dl, el);

  const vote = $('.vote', el);
  $('.count', vote).textContent = idea.vote_count;
  vote.classList.toggle('on', idea.voted);
  vote.title = t(idea.voted ? 'vote.undo' : 'vote.title');
  vote.setAttribute('aria-pressed', String(idea.voted));
  vote.setAttribute('aria-label', `${vote.title} (${t('card.votes', { n: idea.vote_count })})`);
  vote.onclick = async () => {
    if (!(await ensureName())) return;
    try {
      const updated = await api(`/api/ideas/${idea.id}/vote`, { method: 'POST', body: { up: !idea.voted } });
      Object.assign(idea, updated);
      render();
    } catch (e) { alert(e.message); }
  };

  const watchBtn = $('.watch', el);
  const watching = store.watches()[idea.id];
  watchBtn.textContent = t(watching ? 'card.watching' : 'card.watch');
  watchBtn.classList.toggle('on', !!watching);
  watchBtn.onclick = async () => {
    if (watching) return stopWatching(idea);
    if (await ensureName()) openWatch(idea);
  };

  const pin = $('.pin', el);
  pin.textContent = t(idea.pinned ? 'card.unpin' : 'card.pin');
  pin.classList.toggle('on', idea.pinned);
  pin.onclick = async () => {
    if (!(await ensureName())) return;
    await api(`/api/ideas/${idea.id}/pin`, { method: 'POST', body: { pinned: !idea.pinned } });
    load();
  };

  $('.title', el).onclick = () => toggle(idea, el);
  if (open.has(idea.id)) openDetail(idea, el);
  return el;
}

// Hostname of an http(s) link, or '' for anything else, so only safe web links ever become buttons.
function webHost(url) {
  try {
    const u = new URL(url);
    return ['http:', 'https:'].includes(u.protocol) ? u.hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

// Asked from each visitor's browser, so GitHub's limit (60 lookups an hour) applies per person.
async function fetchRelease(repo) {
  const key = `release:${repo}`;
  const hit = JSON.parse(sessionStorage.getItem(key) || 'null');
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.release;
  const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
  let release = null;
  if (r.status === 404) release = null;
  else if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  else {
    const j = await r.json();
    release = {
      tag: j.tag_name, name: j.name || j.tag_name, url: j.html_url, published_at: j.published_at,
      assets: (j.assets || []).map((a) => ({ name: a.name, url: a.browser_download_url })),
    };
  }
  sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), release }));
  return release;
}

async function showRelease(idea, dl, el) {
  let r;
  if (releases.has(idea.repo)) r = releases.get(idea.repo);
  else {
    try { r = await fetchRelease(idea.repo); releases.set(idea.repo, r); }
    catch { $('.repo-line', el).textContent = t('detail.ghDown', { repo: idea.repo }); return; }
  }
  const line = $('.repo-line', el);
  if (!r) {
    line.textContent = t('detail.noRelease', { repo: idea.repo });
    return;
  }
  // One file: download it directly. Several or none: open the release page to choose.
  dl.href = r.assets.length === 1 ? r.assets[0].url : r.url;
  dl.target = '_blank';
  dl.rel = 'noopener';
  dl.title = `${r.name} (${r.tag})`;
  dl.textContent = t('card.download', { tag: r.tag });
  dl.hidden = false;
  line.textContent = t('detail.release', { repo: idea.repo, tag: r.tag, when: ago(r.published_at.replace('T', ' ').replace('Z', '')) });
}

function toggle(idea, el) {
  if (open.has(idea.id)) { open.delete(idea.id); $('.detail', el).hidden = true; }
  else { open.add(idea.id); openDetail(idea, el); }
}

async function openDetail(idea, el) {
  const d = $('.detail', el);
  d.hidden = false;
  $('.desc', el).textContent = idea.description || t('detail.noDesc');
  if (!idea.repo) $('.repo-line', el).textContent = t('detail.noRepo');

  if (config.admin) {
    $('.owner-tools', el).hidden = false;
    const form = $('.edit-form', el);
    const err = $('.error', form);
    const view = [$('.desc', el), $('.owner-tools', el)];
    $('.edit', el).onclick = () => {
      form.title.value = idea.title;
      form.description.value = idea.description;
      form.author.value = idea.author;
      form.link.value = idea.link;
      form.repo.value = idea.repo;
      err.hidden = true;
      form.hidden = false;
      view.forEach((v) => (v.hidden = true));
      form.title.focus();
    };
    $('.cancel-edit', el).onclick = () => { form.hidden = true; view.forEach((v) => (v.hidden = false)); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api(`/api/ideas/${idea.id}`, {
          method: 'PATCH',
          body: { title: form.title.value, description: form.description.value, author: form.author.value, link: form.link.value, repo: form.repo.value },
        });
        releases.clear();
        sessionStorage.clear();
        load();
      } catch (x) { err.textContent = x.message; err.hidden = false; }
    };
    $('.delete', el).onclick = async () => {
      if (!confirm(t('detail.deleteAsk', { title: idea.title }))) return;
      await api(`/api/ideas/${idea.id}`, { method: 'DELETE' });
      open.delete(idea.id);
      load();
    };
  }

  const comments = await api(`/api/ideas/${idea.id}/comments`);
  let fresh = 0; // owner comments appearing for the first time, so they can ease in one after another
  $('.comments', el).replaceChildren(...comments.map((c) => {
    const li = document.createElement('li');
    if (c.kind === 'status') li.className = 'status-note';
    const name = Object.assign(document.createElement('span'), { className: 'who', textContent: c.kind === 'status' ? t('owner.name') : who(c.author) });
    const when = Object.assign(document.createElement('span'), { className: 'when', textContent: ago(c.created_at) });
    const body = Object.assign(document.createElement('div'), { className: 'body', textContent: commentText(c) });
    li.append(name, when, body);
    // Comments made while logged in as owner get a small emoji by the name (words only in the tooltip) and a light tint.
    if (c.is_owner) {
      li.classList.add('by-owner');
      if (!seenComments.has(c.id)) {
        li.classList.add('enter');
        li.style.animationDelay = `${fresh++ * 90}ms`;
      }
      const badge = Object.assign(document.createElement('span'), { className: 'owner-badge', textContent: '🤠', title: t('badge.title') });
      badge.setAttribute('role', 'img');
      badge.setAttribute('aria-label', t('badge.title'));
      name.after(badge);
    }
    // Owner: edit or delete any comment.
    if (config.admin) {
      const tools = Object.assign(document.createElement('span'), { className: 'comment-tools' });
      const edit = Object.assign(document.createElement('button'), { className: 'link', textContent: t('comment.edit') });
      const del = Object.assign(document.createElement('button'), { className: 'link danger-text', textContent: t('comment.delete') });
      edit.onclick = () => {
        const box = Object.assign(document.createElement('textarea'), { value: c.body, rows: 3, maxLength: 4000 });
        const save = Object.assign(document.createElement('button'), { className: 'btn', textContent: t('detail.save') });
        const cancel = Object.assign(document.createElement('button'), { className: 'btn', textContent: t('cancel') });
        const row = Object.assign(document.createElement('div'), { className: 'comment-edit' });
        row.append(box, save, cancel);
        body.replaceWith(row);
        tools.hidden = true;
        box.focus();
        cancel.onclick = () => { row.replaceWith(body); tools.hidden = false; };
        save.onclick = async () => {
          try { await api(`/api/comments/${c.id}`, { method: 'PATCH', body: { body: box.value } }); load(); }
          catch (x) { toast(x.message); }
        };
      };
      del.onclick = async () => {
        if (!confirm(t('comment.deleteAsk'))) return;
        try { await api(`/api/comments/${c.id}`, { method: 'DELETE' }); load(); }
        catch (x) { toast(x.message); }
      };
      // Status notes are generated, so they can be deleted but not edited.
      const mine = Object.assign(document.createElement('button'), { className: 'link', textContent: t(c.is_owner ? 'comment.unmarkMine' : 'comment.markMine') });
      mine.onclick = async () => {
        try { await api(`/api/comments/${c.id}`, { method: 'PATCH', body: { is_owner: !c.is_owner } }); load(); }
        catch (x) { toast(x.message); }
      };
      if (c.kind === 'status') tools.append(del); else tools.append(mine, edit, del);
      li.insertBefore(tools, body);
    }
    return li;
  }));
  comments.forEach((c) => seenComments.add(c.id));

  const form = $('.comment-form', el);
  const openedAt = Date.now();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const author = await ensureName();
    if (!author) return;
    try {
      await api(`/api/ideas/${idea.id}/comments`, {
        method: 'POST',
        body: { body: form.body.value, author, watchToken: store.watches()[idea.id], website: form.website.value, elapsed: Date.now() - openedAt },
      });
      form.reset();
      load();
    } catch (err) { alert(err.message); }
  };
}

// Status-change notes are stored in English; show them in the reader's language.
function commentText(c) {
  if (c.kind !== 'status') return c.body;
  const m = c.body.match(/^Status changed from "(.+?)" to "(.+?)"(?:: ([\s\S]*))?$/);
  if (!m) return c.body;
  const line = t('comment.statusChange', { from: t(`status.${m[1]}`), to: t(`status.${m[2]}`) });
  return m[3] ? `${line}: ${m[3]}` : line;
}

// ---------- dialogs ----------
// Resolves with the saved name, asking for one first if there isn't any. Resolves '' if they cancel.
function ensureName() {
  if (store.name) return Promise.resolve(store.name);
  return new Promise((resolve) => {
    let saved = '';
    const form = dialog('#name-dialog', async (f) => {
      const v = f.name.value.trim();
      if (!v) throw new Error(t('name.required'));
      store.name = v;
      saved = store.name;
      f.reset();
      renderSettings();
    });
    $('#name-dialog').addEventListener('close', () => resolve(saved), { once: true });
    form.name.focus();
  });
}

function dialog(id, onOk) {
  const dlg = $(id);
  const form = $('form', dlg);
  const err = $('.error', form);
  form.onsubmit = async (e) => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    err.hidden = true;
    try { await onOk(form); dlg.close(); }
    catch (x) { err.textContent = x.message; err.hidden = false; }
  };
  err.hidden = true;
  dlg.showModal();
  return form;
}

// Optional Cloudflare Turnstile check on the add form, only when the site owner set it up.
let turnstileWidget = null;
function setupTurnstile() {
  const box = $('#turnstile');
  if (!config.turnstile) return;
  box.hidden = false;
  const render = () => {
    if (turnstileWidget !== null) return window.turnstile.reset(turnstileWidget);
    turnstileWidget = window.turnstile.render(box, {
      sitekey: config.turnstile,
      theme: document.documentElement.dataset.theme,
      language: lang === 'pt' ? 'pt-br' : 'en',
    });
  };
  if (window.turnstile) return render();
  const sc = document.createElement('script');
  sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  sc.onload = render;
  document.head.append(sc);
}

$('#add-btn').onclick = async () => {
  if (!(await ensureName())) return;
  const openedAt = Date.now();
  const form = dialog('#add-dialog', async (f) => {
    const turnstile = config.turnstile && window.turnstile ? window.turnstile.getResponse(turnstileWidget) : '';
    try {
      await api('/api/ideas', {
        method: 'POST',
        body: { title: f.title.value, description: f.description.value, author: store.name, website: f.website.value, elapsed: Date.now() - openedAt, turnstile, link: config.admin ? f.link.value : '' },
      });
    } finally {
      if (turnstileWidget !== null) window.turnstile.reset(turnstileWidget);
    }
    f.reset();
    load();
  });
  $('.owner-only', form).hidden = !config.admin;
  setupTurnstile();
  form.title.focus();
};

function openWatch(idea) {
  const form = dialog('#watch-dialog', async (f) => {
    const { token } = await api(`/api/ideas/${idea.id}/watch`, {
      method: 'POST',
      body: { name: store.name, email: f.email.value, whatsapp: f.whatsapp.value, whatsappKey: f.whatsappKey.value },
    });
    localStorage.setItem('contact', JSON.stringify({ email: f.email.value, whatsapp: f.whatsapp.value, whatsappKey: f.whatsappKey.value }));
    store.setWatch(idea.id, token);
    load();
  });
  $('h3', form).textContent = t('watch.title', { title: idea.title });
  // Remember contact details so watching a second idea is one click.
  const c = JSON.parse(localStorage.getItem('contact') || '{}');
  form.email.value = c.email || '';
  form.whatsapp.value = c.whatsapp || '';
  form.whatsappKey.value = c.whatsappKey || '';
  $('.ch-email', form).hidden = !config.channels.email;
}

async function stopWatching(idea) {
  if (!confirm(t('watch.stop', { title: idea.title }))) return;
  await api(`/api/watch/${store.watches()[idea.id]}`, { method: 'DELETE' });
  store.setWatch(idea.id, null);
  load();
}

$('#owner-btn').onclick = () => {
  if (config.admin) { store.key = ''; return load(); }
  dialog('#owner-dialog', async (f) => {
    store.key = f.key.value.trim();
    let c;
    try { c = await api('/api/config'); } catch (e) { store.key = ''; throw e; }
    if (!c.admin) { store.key = ''; throw new Error(t('owner.wrong')); }
    f.reset();
    load();
  });
};

// ---------- filter and sort ----------
$('#sort').onchange = (e) => { store.sort = e.target.value; render(); };

// ---------- drag to reorder ----------
const sortables = ['#pinned-list', '#idea-list'].map((id) =>
  Sortable.create($(id), {
    handle: '.handle',
    animation: 150,
    onEnd: async () => {
      // Save the whole order: pinned first, then the rest.
      const ids = [...document.querySelectorAll('#pinned-list > li, #idea-list > li')].map((li) => Number(li.dataset.id));
      await api('/api/reorder', { method: 'POST', body: { ids } });
      load();
    },
  })
);

// ---------- tabs and settings ----------
function showTab(name) {
  for (const tab of ['ideas', 'settings']) {
    $(`#tab-${tab}`).setAttribute('aria-selected', String(tab === name));
    $(`#view-${tab}`).hidden = tab !== name;
  }
  $('#add-btn').hidden = name !== 'ideas';
}
$('#tab-ideas').onclick = () => showTab('ideas');
$('#tab-settings').onclick = () => showTab('settings');

function renderSettings() {
  const nameInput = $('#name-input');
  if (document.activeElement !== nameInput) nameInput.value = store.name;
  nameInput.oninput = () => { store.name = nameInput.value; };
  const langs = $('#lang-choice');
  langs.replaceChildren(...Object.entries(LANGS).map(([code, label]) => {
    const b = Object.assign(document.createElement('button'), { textContent: label });
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(code === lang));
    b.onclick = () => { setLang(code); applyLanguage(); };
    return b;
  }));
  const theme = document.documentElement.dataset.theme;
  document.querySelectorAll('#theme-choice button').forEach((b) => {
    b.setAttribute('aria-checked', String(b.dataset.themeValue === theme));
    b.onclick = () => {
      document.documentElement.dataset.theme = b.dataset.themeValue;
      localStorage.setItem('theme', b.dataset.themeValue);
      $('meta[name=theme-color]').content = b.dataset.themeValue === 'light' ? '#f7f5f5' : '#0b0b0c';
      renderSettings();
    };
  });
}

function applyLanguage() {
  translatePage();
  document.title = t('app.title');
  renderSettings();
  render();
}

// ---------- load ----------
async function load() {
  const sentKey = store.key;
  try {
    [config, ideas] = await Promise.all([api('/api/config'), api('/api/ideas')]);
  } catch (e) {
    toast(e.message);
    throw e;
  }
  // A saved owner key that no longer works (for example after changing it) is dropped.
  // (Only if the key wasn't changed while this request was in flight, e.g. by logging in.)
  if (sentKey && sentKey === store.key && !config.admin) store.key = '';
  render();
}

// Small message at the bottom of the screen, for errors outside a dialog.
function toast(msg) {
  let el = $('#toast');
  if (!el) {
    el = Object.assign(document.createElement('div'), { id: 'toast', role: 'alert' });
    document.body.append(el);
  }
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 6000);
}
window.addEventListener('unhandledrejection', (e) => toast(e.reason?.message || String(e.reason)));

translatePage();
document.title = t('app.title');
renderSettings();
load().then(() => {
  // Links in notifications point at #idea-N: open that one.
  const m = location.hash.match(/^#idea-(\d+)$/);
  if (m) {
    const el = document.getElementById(`idea-${m[1]}`);
    const idea = ideas.find((i) => i.id === Number(m[1]));
    if (el && idea) { toggle(idea, el); el.scrollIntoView({ block: 'center' }); }
  }
}).catch(() => {}); // the error is already shown on screen by load()
// Pick up changes from friends every 30 seconds.
setInterval(() => { if (!document.hidden && !document.querySelector('dialog[open]') && !document.activeElement?.matches('textarea, input')) load(); }, 30000);

// ---------- install as an app ----------
// Chrome, Edge and Android offer an install prompt; iPhone and iPad have none, so we explain the manual steps.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

const installBtn = $('#install-btn');
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let installPrompt = null;

function updateInstallButton() {
  installBtn.hidden = isInstalled() || !(installPrompt || isIOS());
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // keep the browser's own banner away; the button in the footer does it instead
  installPrompt = e;
  updateInstallButton();
});
window.addEventListener('appinstalled', () => { installPrompt = null; updateInstallButton(); });

installBtn.onclick = async () => {
  if (installPrompt) {
    const p = installPrompt;
    installPrompt = null;
    p.prompt();
    await p.userChoice.catch(() => {});
    updateInstallButton();
  } else if (isIOS()) {
    $('#install-dialog').showModal();
  }
};
updateInstallButton();
