// Creates the tables the first time the Worker runs, so there are no migrations to apply by hand.
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS ideas (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    author      TEXT NOT NULL DEFAULT 'Anonymous',
    status      TEXT NOT NULL DEFAULT 'Idea',
    repo        TEXT NOT NULL DEFAULT '',
    link        TEXT NOT NULL DEFAULT '',
    pinned      INTEGER NOT NULL DEFAULT 0,
    position    REAL NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS comments (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    idea_id    INTEGER NOT NULL,
    author     TEXT NOT NULL DEFAULT 'Anonymous',
    body       TEXT NOT NULL,
    kind       TEXT NOT NULL DEFAULT 'comment',
    is_owner   INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS watchers (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    idea_id      INTEGER NOT NULL,
    name         TEXT NOT NULL DEFAULT '',
    email        TEXT NOT NULL DEFAULT '',
    whatsapp     TEXT NOT NULL DEFAULT '',
    whatsapp_key TEXT NOT NULL DEFAULT '',
    token        TEXT NOT NULL UNIQUE,
    lang         TEXT NOT NULL DEFAULT 'en',
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS votes (
    idea_id    INTEGER NOT NULL,
    voter      TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (idea_id, voter)
  )`,
  `CREATE TABLE IF NOT EXISTS hits (
    key TEXT NOT NULL,
    at  INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS hits_key ON hits(key, at)',
  'CREATE INDEX IF NOT EXISTS comments_idea ON comments(idea_id)',
  'CREATE INDEX IF NOT EXISTS watchers_idea ON watchers(idea_id)',
];

// Columns added after the first release. Adding one that already exists fails, which is fine.
const UPGRADES = [
  "ALTER TABLE watchers ADD COLUMN lang TEXT NOT NULL DEFAULT 'en'",
  'ALTER TABLE comments ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0',
  "ALTER TABLE ideas ADD COLUMN link TEXT NOT NULL DEFAULT ''",
];

let ready;

async function setup(db) {
  await db.batch(STATEMENTS.map((s) => db.prepare(s)));
  for (const sql of UPGRADES) {
    try {
      await db.prepare(sql).run();
    } catch (e) {
      if (!/duplicate column/i.test(String(e.message))) throw e;
    }
  }
}

export function ensureSchema(db) {
  ready ??= setup(db).catch((e) => {
    ready = undefined; // try again on the next request
    throw e;
  });
  return ready;
}
