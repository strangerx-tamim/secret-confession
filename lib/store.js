'use strict';
/*
 * Data layer.
 * - DATABASE_URL set  -> Postgres (Neon works). Tables auto-created.
 *   Each collection is its own table (id TEXT PK, data JSONB). Requests run
 *   inside a transaction guarded by an advisory lock, load state, mutate,
 *   and write back only the collections that changed. Simple and safe at
 *   launch scale; move hot collections to typed columns as traffic grows.
 * - DATABASE_URL unset -> in-memory store, ONLY so local smoke tests and
 *   first boot work. /api/health reports db:"memory" honestly. Production
 *   must set DATABASE_URL or data resets on every cold start.
 */
const COLLECTIONS = [
  'guests', 'confessions', 'reactions', 'comments', 'comment_reactions',
  'polls', 'poll_options', 'poll_votes', 'saved_posts', 'notifications', 'votes', 'comment_votes',
  'reports', 'blocked_users', 'moderation_logs', 'appeals', 'rate_events', 'bans'
];
const DEFAULT_CATEGORIES = [
  'Bangladesh', 'Love', 'Crush', 'Relationship', 'Friendship', 'College Life', 'Family',
  'Personal Secrets', 'Funny', 'Sad', 'Life Stories', 'Other'
];
// Stored category values are legacy/internal; the UI display-maps them to
// neutral community names (s/People, s/AskSECRET, ...) so existing posts
// keep working unchanged.

function emptyState() {
  const s = { settings: { adminGuestId: null, announcement: '', aiEnabled: true, siteName: 'SECRET' },
    categories: DEFAULT_CATEGORIES.map((name, i) => ({ id: 'cat_' + (i + 1), name, active: true })) };
  for (const c of COLLECTIONS) s[c] = [];
  return s;
}

let memoryState = emptyState();
let pool = null;
let tablesReady = false;

function dbMode() { return process.env.DATABASE_URL ? 'postgres' : 'memory'; }

function getPool() {
  if (!pool) {
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false },
      max: 3
    });
  }
  return pool;
}

async function ensureTables(client) {
  if (tablesReady) return;
  for (const t of [...COLLECTIONS, 'site_settings', 'categories']) {
    await client.query(
      `CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  }
  tablesReady = true;
}

async function loadFromDb(client) {
  const state = emptyState();
  for (const t of COLLECTIONS) {
    const r = await client.query(`SELECT data FROM ${t}`);
    state[t] = r.rows.map((x) => x.data);
  }
  const cats = await client.query('SELECT data FROM categories');
  if (cats.rows.length) state.categories = cats.rows.map((x) => x.data);
  const set = await client.query("SELECT data FROM site_settings WHERE id = 'main'");
  if (set.rows.length) state.settings = { ...state.settings, ...set.rows[0].data };
  return state;
}

async function persistChanged(client, before, state) {
  const writeCollection = async (table, rows) => {
    await client.query(`DELETE FROM ${table}`);
    for (const row of rows) {
      await client.query(
        `INSERT INTO ${table} (id, data) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
        [String(row.id), JSON.stringify(row)]);
    }
  };
  for (const t of COLLECTIONS) {
    if (JSON.stringify(before[t]) !== JSON.stringify(state[t])) await writeCollection(t, state[t]);
  }
  if (JSON.stringify(before.categories) !== JSON.stringify(state.categories)) {
    await writeCollection('categories', state.categories);
  }
  if (JSON.stringify(before.settings) !== JSON.stringify(state.settings)) {
    await client.query(
      "INSERT INTO site_settings (id, data) VALUES ('main', $1::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data",
      [JSON.stringify(state.settings)]);
  }
}

/* fn(state) -> { status, body }. Throw {status, message} for errors. */
async function withState(fn) {
  if (dbMode() === 'memory') return fn(memoryState);
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(727272)');
    await ensureTables(client);
    const state = await loadFromDb(client);
    const before = JSON.parse(JSON.stringify(state));
    const result = await fn(state);
    await persistChanged(client, before, state);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { withState, dbMode, COLLECTIONS, DEFAULT_CATEGORIES };
