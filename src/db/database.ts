import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);

  initSchema(db);
  return db;
}

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      name TEXT PRIMARY KEY,
      root_path TEXT,
      brief TEXT NOT NULL DEFAULT '',
      architecture TEXT NOT NULL DEFAULT '',
      architecture_source TEXT,
      stack_json TEXT NOT NULL DEFAULT '[]',
      conventions_json TEXT NOT NULL DEFAULT '[]',
      next_decision_seq INTEGER NOT NULL DEFAULT 1,
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS decisions (
      id TEXT PRIMARY KEY,
      project TEXT NOT NULL REFERENCES projects(name) ON DELETE CASCADE,
      code TEXT NOT NULL,
      title TEXT NOT NULL,
      decision TEXT NOT NULL,
      rationale TEXT NOT NULL,
      rejected_alternatives_json TEXT NOT NULL DEFAULT '[]',
      constraints_json TEXT NOT NULL DEFAULT '[]',
      strength TEXT NOT NULL DEFAULT 'preference'
        CHECK (strength IN ('hard_constraint', 'preference', 'historical')),
      revisit_when TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'superseded', 'drifted', 'deprecated')),
      superseded_by TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      commit_sha TEXT,
      recorded_by TEXT NOT NULL DEFAULT 'user',
      version INTEGER NOT NULL DEFAULT 1,
      embedding BLOB,
      embedding_model TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project, code)
    );

    CREATE TABLE IF NOT EXISTS code_anchors (
      id TEXT PRIMARY KEY,
      decision_id TEXT NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
      project TEXT NOT NULL,
      anchor_type TEXT NOT NULL
        CHECK (anchor_type IN ('project', 'glob', 'file', 'symbol')),
      path TEXT NOT NULL,
      symbol TEXT,
      content_hash TEXT,
      start_line INTEGER,
      end_line INTEGER,
      last_verified_at TEXT
    );

    CREATE TABLE IF NOT EXISTS decision_links (
      from_id TEXT NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
      to_id TEXT NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
      relation TEXT NOT NULL
        CHECK (relation IN ('SUPERSEDES', 'DEPENDS_ON', 'CONFLICTS_WITH', 'REFINES')),
      created_at TEXT NOT NULL,
      PRIMARY KEY (from_id, to_id, relation)
    );

    CREATE TABLE IF NOT EXISTS module_summaries (
      id TEXT PRIMARY KEY,
      project TEXT NOT NULL REFERENCES projects(name) ON DELETE CASCADE,
      path TEXT NOT NULL,
      summary TEXT NOT NULL,
      key_symbols_json TEXT NOT NULL DEFAULT '[]',
      content_hash TEXT,
      recorded_by TEXT NOT NULL DEFAULT 'user',
      version INTEGER NOT NULL DEFAULT 1,
      embedding BLOB,
      embedding_model TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(project, path)
    );

    CREATE TABLE IF NOT EXISTS revisions (
      id TEXT PRIMARY KEY,
      project TEXT NOT NULL REFERENCES projects(name) ON DELETE CASCADE,
      entity_type TEXT NOT NULL
        CHECK (entity_type IN ('project_brief', 'decision', 'summary')),
      entity_id TEXT NOT NULL,
      entity_label TEXT NOT NULL,
      version INTEGER NOT NULL,
      change_summary TEXT NOT NULL DEFAULT '',
      recorded_by TEXT NOT NULL DEFAULT 'user',
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(entity_type, entity_id, version)
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
      project UNINDEXED,
      entity_type UNINDEXED,
      entity_id UNINDEXED,
      title,
      body,
      tags
    );

    CREATE INDEX IF NOT EXISTS idx_decisions_project_status
      ON decisions(project, status);
    CREATE INDEX IF NOT EXISTS idx_code_anchors_project_path
      ON code_anchors(project, path);
    CREATE INDEX IF NOT EXISTS idx_code_anchors_decision_id
      ON code_anchors(decision_id);
    CREATE INDEX IF NOT EXISTS idx_module_summaries_project_path
      ON module_summaries(project, path);
    CREATE INDEX IF NOT EXISTS idx_revisions_lookup
      ON revisions(project, entity_type, entity_id, version DESC);
  `);

  // Safe idempotent migrations for existing databases
  ensureColumn(db, "projects", "version", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "decisions", "version", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "module_summaries", "version", "INTEGER NOT NULL DEFAULT 1");
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback failure if transaction was already closed
    }
    throw err;
  }
}

export interface FtsEntry {
  project: string;
  entityType: "decision" | "summary";
  entityId: string;
  title: string;
  body: string;
  tags: string;
}

export function syncFtsEntry(db: DatabaseSync, entry: FtsEntry): void {
  deleteFtsEntry(db, entry.entityType, entry.entityId);
  db.prepare(
    `INSERT INTO memory_fts (project, entity_type, entity_id, title, body, tags)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(entry.project, entry.entityType, entry.entityId, entry.title, entry.body, entry.tags);
}

export function deleteFtsEntry(
  db: DatabaseSync,
  entityType: "decision" | "summary",
  entityId: string
): void {
  db.prepare(`DELETE FROM memory_fts WHERE entity_type = ? AND entity_id = ?`).run(
    entityType,
    entityId
  );
}

export function clearProjectFts(db: DatabaseSync, project: string): void {
  db.prepare(`DELETE FROM memory_fts WHERE project = ?`).run(project);
}

export function buildFtsQuery(rawQuery: string): string | null {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^[^a-zA-Z0-9_./:-]+|[^a-zA-Z0-9_./:-]+$/g, ""))
    .filter((t) => t.length > 0);

  if (tokens.length === 0) return null;

  // Deduplicate while preserving order, quote each token safely for FTS5
  const seen = new Set<string>();
  const quoted: string[] = [];
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    const escaped = token.replace(/"/g, '""');
    quoted.push(`"${escaped}"`);
  }

  return quoted.join(" OR ");
}
