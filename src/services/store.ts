import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  buildFtsQuery,
  clearProjectFts,
  openDatabase,
  syncFtsEntry,
  withTransaction,
} from "../db/database.js";
import type {
  AnchorType,
  AnchorWarning,
  CodeAnchorInput,
  CodeAnchorRecord,
  CodeContextDecision,
  CodeContextResult,
  DecisionLinkInput,
  DecisionLinkRecord,
  DecisionRecord,
  DecisionRelation,
  DecisionStatus,
  DecisionStrength,
  DriftItem,
  DriftReport,
  ModuleSummaryRecord,
  ProjectBriefResult,
  ProjectExportSnapshot,
  ProjectRecord,
  ProjectSummaryStats,
  RecordDecisionResult,
  RevisionEntityType,
  RevisionFieldDiff,
  RevisionRecord,
  SearchResult,
} from "../types.js";
import {
  computeAnchorHash,
  isPathInsideDir,
  matchesGlob,
  normalizeRelativePath,
  resolveSafeFilePath,
  sha256Hex,
} from "./anchors.js";
import {
  bufferToFloat32,
  cosineSimilarity,
  createOllamaEmbeddingClient,
  float32ToBuffer,
  type EmbeddingClient,
} from "./embeddings.js";
import { getGitHeadSha, scanProjectMetadata } from "./repoScanner.js";

const RRF_K = 60;
const ARCHITECTURE_EXCERPT_CHARS = 1200;

export interface MemoriaStoreOptions {
  dbPath: string;
  exportDir: string;
  readOnly?: boolean;
  embeddingClient?: EmbeddingClient;
  ollamaUrl?: string | null;
  embedModel?: string;
}

export interface InitProjectInput {
  name: string;
  rootPath: string;
  brief?: string;
  architecture?: string;
  conventions?: string[];
  stack?: string[];
}

export interface UpdateProjectBriefInput {
  project: string;
  rootPath?: string;
  brief?: string;
  architecture?: string;
  architectureSource?: string | null;
  conventions?: string[];
  stack?: string[];
  rescanArchitecture?: boolean;
  changeSummary?: string;
  recordedBy?: string;
}

export interface RecordDecisionInput {
  project: string;
  title: string;
  decision: string;
  rationale: string;
  rejectedAlternatives?: string[];
  constraints?: string[];
  strength?: DecisionStrength;
  revisitWhen?: string;
  tags?: string[];
  anchors?: CodeAnchorInput[];
  supersedes?: string;
  links?: DecisionLinkInput[];
  recordedBy?: string;
}

export interface UpdateDecisionInput {
  project: string;
  code: string;
  title?: string;
  decision?: string;
  rationale?: string;
  rejectedAlternatives?: string[];
  constraints?: string[];
  tags?: string[];
  anchors?: CodeAnchorInput[];
  status?: DecisionStatus;
  strength?: DecisionStrength;
  revisitWhen?: string;
  note?: string;
  reverifyAnchors?: boolean;
  changeSummary?: string;
  recordedBy?: string;
}

export interface SaveModuleSummaryInput {
  project: string;
  path: string;
  summary: string;
  keySymbols?: string[];
  changeSummary?: string;
  recordedBy?: string;
}

interface RawProjectRow {
  name: string;
  root_path: string | null;
  brief: string;
  architecture: string;
  architecture_source: string | null;
  stack_json: string;
  conventions_json: string;
  next_decision_seq: number;
  version: number;
  created_at: string;
  updated_at: string;
}

interface RawDecisionRow {
  id: string;
  project: string;
  code: string;
  title: string;
  decision: string;
  rationale: string;
  rejected_alternatives_json: string;
  constraints_json: string;
  strength: DecisionStrength;
  revisit_when: string;
  status: DecisionStatus;
  superseded_by: string | null;
  tags_json: string;
  commit_sha: string | null;
  recorded_by: string;
  version: number;
  embedding: Uint8Array | null;
  embedding_model: string | null;
  created_at: string;
  updated_at: string;
}

interface RawAnchorRow {
  id: string;
  decision_id: string;
  project: string;
  anchor_type: AnchorType;
  path: string;
  symbol: string | null;
  content_hash: string | null;
  start_line: number | null;
  end_line: number | null;
  last_verified_at: string | null;
}

interface RawSummaryRow {
  id: string;
  project: string;
  path: string;
  summary: string;
  key_symbols_json: string;
  content_hash: string | null;
  recorded_by: string;
  version: number;
  embedding: Uint8Array | null;
  embedding_model: string | null;
  updated_at: string;
}

interface RawRevisionRow {
  id: string;
  project: string;
  entity_type: RevisionEntityType;
  entity_id: string;
  entity_label: string;
  version: number;
  change_summary: string;
  recorded_by: string;
  snapshot_json: string;
  created_at: string;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

function computeSnapshotDiff(
  prevSnapshot: Record<string, unknown> | null,
  nextSnapshot: Record<string, unknown>
): RevisionFieldDiff[] {
  if (!prevSnapshot) return [];
  const keys = Array.from(new Set([...Object.keys(prevSnapshot), ...Object.keys(nextSnapshot)])).sort();
  const diffs: RevisionFieldDiff[] = [];
  for (const field of keys) {
    const before = prevSnapshot[field];
    const after = nextSnapshot[field];
    if (canonicalJson(before) !== canonicalJson(after)) {
      diffs.push({ field, before: before ?? null, after: after ?? null });
    }
  }
  return diffs;
}

function buildProjectSnapshot(p: {
  brief: string;
  architecture: string;
  architectureSource: string | null;
  stack: string[];
  conventions: string[];
  rootPath: string | null;
}): Record<string, unknown> {
  return {
    brief: p.brief,
    architecture: p.architecture,
    architectureSource: p.architectureSource,
    stack: p.stack,
    conventions: p.conventions,
    rootPath: p.rootPath,
  };
}

function buildDecisionSnapshot(d: {
  code: string;
  title: string;
  decision: string;
  rationale: string;
  rejectedAlternatives: string[];
  constraints: string[];
  strength: DecisionStrength;
  revisitWhen: string;
  status: DecisionStatus;
  supersededBy: string | null;
  tags: string[];
  commitSha: string | null;
  anchors: Array<{ type: AnchorType; path: string; symbol: string | null }>;
}): Record<string, unknown> {
  return {
    code: d.code,
    title: d.title,
    decision: d.decision,
    rationale: d.rationale,
    rejectedAlternatives: d.rejectedAlternatives,
    constraints: d.constraints,
    strength: d.strength,
    revisitWhen: d.revisitWhen,
    status: d.status,
    supersededBy: d.supersededBy,
    tags: d.tags,
    commitSha: d.commitSha,
    anchors: d.anchors.map((a) => ({ type: a.type, path: a.path, symbol: a.symbol ?? null })),
  };
}

function buildSummarySnapshot(s: {
  path: string;
  summary: string;
  keySymbols: string[];
}): Record<string, unknown> {
  return {
    path: s.path,
    summary: s.summary,
    keySymbols: s.keySymbols,
  };
}

function insertRevision(
  db: DatabaseSync,
  entry: {
    id?: string;
    project: string;
    entityType: RevisionEntityType;
    entityId: string;
    entityLabel: string;
    version: number;
    changeSummary: string;
    recordedBy: string;
    snapshot: Record<string, unknown>;
    createdAt: string;
  }
): void {
  db.prepare(
    `INSERT OR REPLACE INTO revisions
     (id, project, entity_type, entity_id, entity_label, version, change_summary, recorded_by, snapshot_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id ?? crypto.randomUUID(),
    entry.project,
    entry.entityType,
    entry.entityId,
    entry.entityLabel,
    entry.version,
    entry.changeSummary,
    entry.recordedBy,
    JSON.stringify(entry.snapshot),
    entry.createdAt
  );
}

function parseJsonArray<T = string>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function formatDecisionCode(seq: number): string {
  return `DEC-${String(seq).padStart(3, "0")}`;
}

function parseDecisionSeq(code: string): number | null {
  const match = /^DEC-(\d+)$/i.exec(code.trim());
  if (!match) return null;
  return Number.parseInt(match[1], 10);
}

function sanitizeProjectNameForPath(project: string): string {
  const cleaned = project
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!cleaned) {
    throw new Error(`Invalid project name: ${project}`);
  }
  return cleaned;
}

function strengthOrder(strength: DecisionStrength): number {
  switch (strength) {
    case "hard_constraint":
      return 0;
    case "preference":
      return 1;
    case "historical":
      return 2;
  }
}

function normalizeSummaryPath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!trimmed || trimmed === ".") return ".";
  return normalizeRelativePath(trimmed);
}

function summaryCoversTarget(summaryPath: string, targetPath: string): boolean {
  if (summaryPath === ".") return true;
  if (summaryPath === targetPath) return true;
  if (targetPath.startsWith(`${summaryPath}/`)) return true;
  return false;
}

function decisionSearchText(d: {
  code: string;
  title: string;
  decision: string;
  rationale: string;
  rejectedAlternatives: string[];
  constraints: string[];
  revisitWhen: string;
  tags: string[];
  anchors: Array<{ path: string; symbol?: string | null }>;
}): { title: string; body: string; tags: string } {
  const anchorText = d.anchors
    .map((a) => (a.symbol ? `${a.path}::${a.symbol}` : a.path))
    .filter(Boolean)
    .join(" ");

  const bodyParts = [
    d.decision,
    d.rationale,
    d.rejectedAlternatives.length ? `Rejected alternatives: ${d.rejectedAlternatives.join("; ")}` : "",
    d.constraints.length ? `Constraints: ${d.constraints.join("; ")}` : "",
    d.revisitWhen ? `Revisit when: ${d.revisitWhen}` : "",
    anchorText ? `Anchors: ${anchorText}` : "",
  ].filter(Boolean);

  return {
    title: `${d.code} ${d.title}`,
    body: bodyParts.join("\n"),
    tags: d.tags.join(" "),
  };
}

function snippetOf(text: string, maxLen = 220): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).trimEnd()}...`;
}

export class MemoriaStore {
  readonly db: DatabaseSync;
  readonly dbPath: string;
  readonly exportDir: string;
  readonly readOnly: boolean;
  readonly embeddings: EmbeddingClient;

  constructor(options: MemoriaStoreOptions) {
    this.dbPath = options.dbPath;
    this.exportDir = options.exportDir;
    this.readOnly = Boolean(options.readOnly);
    this.db = openDatabase(options.dbPath);
    this.embeddings =
      options.embeddingClient ??
      createOllamaEmbeddingClient(options.ollamaUrl ?? null, options.embedModel ?? "nomic-embed-text");
  }

  close(): void {
    this.db.close();
  }

  private assertWritable(): void {
    if (this.readOnly) {
      throw new Error("Memoria is running in read-only mode (MEMORIA_READ_ONLY=true).");
    }
  }

  private requireProject(name: string): ProjectRecord {
    const row = this.db
      .prepare(`SELECT * FROM projects WHERE name = ?`)
      .get(name) as RawProjectRow | undefined;
    if (!row) {
      throw new Error(`Project "${name}" is not registered. Run init_project first.`);
    }
    return this.mapProject(row);
  }

  private mapProject(row: RawProjectRow): ProjectRecord {
    return {
      name: row.name,
      rootPath: row.root_path,
      brief: row.brief,
      architecture: row.architecture,
      architectureSource: row.architecture_source,
      stack: parseJsonArray(row.stack_json),
      conventions: parseJsonArray(row.conventions_json),
      nextDecisionSeq: Number(row.next_decision_seq),
      version: Number(row.version ?? 1),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapAnchor(row: RawAnchorRow): CodeAnchorRecord {
    return {
      id: row.id,
      decisionId: row.decision_id,
      project: row.project,
      type: row.anchor_type,
      path: row.path,
      symbol: row.symbol,
      contentHash: row.content_hash,
      startLine: row.start_line,
      endLine: row.end_line,
      lastVerifiedAt: row.last_verified_at,
    };
  }

  private mapSummary(row: RawSummaryRow): ModuleSummaryRecord {
    return {
      id: row.id,
      project: row.project,
      path: row.path,
      summary: row.summary,
      keySymbols: parseJsonArray(row.key_symbols_json),
      contentHash: row.content_hash,
      recordedBy: row.recorded_by,
      version: Number(row.version ?? 1),
      updatedAt: row.updated_at,
    };
  }

  private loadDecisionRecords(rows: RawDecisionRow[]): DecisionRecord[] {
    if (rows.length === 0) return [];
    const decisionIds = rows.map((r) => r.id);
    const placeholders = decisionIds.map(() => "?").join(",");

    const anchorRows = this.db
      .prepare(
        `SELECT * FROM code_anchors
         WHERE decision_id IN (${placeholders})
         ORDER BY anchor_type, path, symbol`
      )
      .all(...decisionIds) as unknown as RawAnchorRow[];

    const anchorsByDecision = new Map<string, CodeAnchorRecord[]>();
    for (const row of anchorRows) {
      const list = anchorsByDecision.get(row.decision_id) ?? [];
      list.push(this.mapAnchor(row));
      anchorsByDecision.set(row.decision_id, list);
    }

    const linkRows = this.db
      .prepare(
        `SELECT l.from_id, l.to_id, l.relation, l.created_at,
                df.code AS from_code, dt.code AS to_code
         FROM decision_links l
         JOIN decisions df ON df.id = l.from_id
         JOIN decisions dt ON dt.id = l.to_id
         WHERE l.from_id IN (${placeholders}) OR l.to_id IN (${placeholders})
         ORDER BY l.relation, df.code, dt.code`
      )
      .all(...decisionIds, ...decisionIds) as unknown as Array<{
      from_id: string;
      to_id: string;
      relation: DecisionRelation;
      created_at: string;
      from_code: string;
      to_code: string;
    }>;

    const linksByDecision = new Map<string, DecisionLinkRecord[]>();
    for (const row of linkRows) {
      if (decisionIds.includes(row.from_id)) {
        const list = linksByDecision.get(row.from_id) ?? [];
        list.push({
          fromCode: row.from_code,
          toCode: row.to_code,
          relation: row.relation,
          direction: "outgoing",
          createdAt: row.created_at,
        });
        linksByDecision.set(row.from_id, list);
      }
      if (decisionIds.includes(row.to_id)) {
        const list = linksByDecision.get(row.to_id) ?? [];
        list.push({
          fromCode: row.from_code,
          toCode: row.to_code,
          relation: row.relation,
          direction: "incoming",
          createdAt: row.created_at,
        });
        linksByDecision.set(row.to_id, list);
      }
    }

    return rows.map((row) => ({
      id: row.id,
      project: row.project,
      code: row.code,
      title: row.title,
      decision: row.decision,
      rationale: row.rationale,
      rejectedAlternatives: parseJsonArray(row.rejected_alternatives_json),
      constraints: parseJsonArray(row.constraints_json),
      strength: row.strength,
      revisitWhen: row.revisit_when,
      status: row.status,
      supersededBy: row.superseded_by,
      tags: parseJsonArray(row.tags_json),
      commitSha: row.commit_sha,
      recordedBy: row.recorded_by,
      version: Number(row.version ?? 1),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      anchors: anchorsByDecision.get(row.id) ?? [],
      links: linksByDecision.get(row.id) ?? [],
    }));
  }

  private getDecisionByCode(project: string, code: string): DecisionRecord | null {
    const normalized = code.trim().toUpperCase();
    const row = this.db
      .prepare(`SELECT * FROM decisions WHERE project = ? AND UPPER(code) = ?`)
      .get(project, normalized) as RawDecisionRow | undefined;
    if (!row) return null;
    return this.loadDecisionRecords([row])[0] ?? null;
  }

  listProjects(): ProjectSummaryStats[] {
    const rows = this.db
      .prepare(
        `SELECT
           p.name,
           p.root_path,
           p.updated_at,
           (SELECT COUNT(*) FROM decisions d WHERE d.project = p.name AND d.status = 'active') AS active_decisions,
           (SELECT COUNT(*) FROM decisions d WHERE d.project = p.name AND d.status = 'drifted') AS drifted_decisions,
           (SELECT COUNT(*) FROM decisions d WHERE d.project = p.name) AS total_decisions,
           (SELECT COUNT(*) FROM module_summaries m WHERE m.project = p.name) AS module_summaries
         FROM projects p
         ORDER BY p.name ASC`
      )
      .all() as unknown as Array<{
      name: string;
      root_path: string | null;
      updated_at: string;
      active_decisions: number;
      drifted_decisions: number;
      total_decisions: number;
      module_summaries: number;
    }>;

    return rows.map((r) => ({
      name: r.name,
      rootPath: r.root_path,
      activeDecisions: Number(r.active_decisions),
      driftedDecisions: Number(r.drifted_decisions),
      totalDecisions: Number(r.total_decisions),
      moduleSummaries: Number(r.module_summaries),
      updatedAt: r.updated_at,
    }));
  }

  initProject(input: InitProjectInput): ProjectRecord {
    this.assertWritable();
    const name = input.name.trim();
    if (!name) throw new Error("Project name is required.");

    const scanned = scanProjectMetadata(input.rootPath);
    const now = new Date().toISOString();

    const existing = this.db
      .prepare(`SELECT * FROM projects WHERE name = ?`)
      .get(name) as RawProjectRow | undefined;

    const draftBrief =
      input.brief !== undefined
        ? input.brief.trim()
        : existing?.brief ||
          [
            scanned.readmeExcerpt ? scanned.readmeExcerpt : `Project rooted at ${scanned.rootPath}.`,
            scanned.topLevelEntries.length
              ? `\nTop-level layout: ${scanned.topLevelEntries.join(", ")}`
              : "",
          ]
            .filter(Boolean)
            .join("\n");

    const architecture =
      input.architecture !== undefined
        ? input.architecture.trim()
        : scanned.architecture || existing?.architecture || "";

    const architectureSource =
      input.architecture !== undefined
        ? "manual"
        : scanned.architecture
          ? scanned.architectureSource
          : existing?.architecture_source ?? null;

    const stack = input.stack !== undefined ? input.stack : scanned.stack.length ? scanned.stack : parseJsonArray(existing?.stack_json);
    const conventions =
      input.conventions !== undefined ? input.conventions : parseJsonArray(existing?.conventions_json);

    withTransaction(this.db, () => {
      let nextVersion = 1;
      if (existing) {
        nextVersion = Number(existing.version ?? 1) + 1;
        this.db
          .prepare(
            `UPDATE projects
             SET root_path = ?, brief = ?, architecture = ?, architecture_source = ?,
                 stack_json = ?, conventions_json = ?, version = ?, updated_at = ?
             WHERE name = ?`
          )
          .run(
            scanned.rootPath,
            draftBrief,
            architecture,
            architectureSource,
            JSON.stringify(stack),
            JSON.stringify(conventions),
            nextVersion,
            now,
            name
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO projects
             (name, root_path, brief, architecture, architecture_source, stack_json, conventions_json, next_decision_seq, version, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`
          )
          .run(
            name,
            scanned.rootPath,
            draftBrief,
            architecture,
            architectureSource,
            JSON.stringify(stack),
            JSON.stringify(conventions),
            now,
            now
          );
      }

      insertRevision(this.db, {
        project: name,
        entityType: "project_brief",
        entityId: name,
        entityLabel: name,
        version: nextVersion,
        changeSummary: existing ? "Re-initialized project brief" : "Initialized project brief",
        recordedBy: "user",
        snapshot: buildProjectSnapshot({
          brief: draftBrief,
          architecture,
          architectureSource,
          stack,
          conventions,
          rootPath: scanned.rootPath,
        }),
        createdAt: now,
      });
    });

    return this.requireProject(name);
  }

  deleteProject(projectName: string): {
    name: string;
    deletedDecisions: number;
    deletedSummaries: number;
  } {
    this.assertWritable();
    const project = this.requireProject(projectName);

    let deletedDecisions = 0;
    let deletedSummaries = 0;

    withTransaction(this.db, () => {
      const decRow = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM decisions WHERE project = ?`)
        .get(project.name) as { cnt: number };
      const sumRow = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM module_summaries WHERE project = ?`)
        .get(project.name) as { cnt: number };
      deletedDecisions = Number(decRow.cnt);
      deletedSummaries = Number(sumRow.cnt);

      clearProjectFts(this.db, project.name);
      this.db.prepare(`DELETE FROM projects WHERE name = ?`).run(project.name);
    });

    return { name: project.name, deletedDecisions, deletedSummaries };
  }

  updateProjectBrief(input: UpdateProjectBriefInput): ProjectRecord {
    this.assertWritable();
    const current = this.requireProject(input.project);
    const now = new Date().toISOString();

    let rootPath = current.rootPath;
    if (input.rootPath !== undefined) {
      const resolved = path.resolve(input.rootPath);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        throw new Error(`Project root_path does not exist or is not a directory: ${resolved}`);
      }
      rootPath = resolved;
    }

    let architecture = input.architecture !== undefined ? input.architecture.trim() : current.architecture;
    let architectureSource =
      input.architectureSource !== undefined
        ? input.architectureSource
        : input.architecture !== undefined
          ? "manual"
          : current.architectureSource;

    if (input.rescanArchitecture && rootPath) {
      const scanned = scanProjectMetadata(rootPath);
      if (scanned.architecture) {
        architecture = scanned.architecture;
        architectureSource = scanned.architectureSource;
      }
    }

    const brief = input.brief !== undefined ? input.brief.trim() : current.brief;
    const stack = input.stack !== undefined ? input.stack : current.stack;
    const conventions = input.conventions !== undefined ? input.conventions : current.conventions;
    const nextVersion = current.version + 1;
    const recordedBy = input.recordedBy?.trim() || "user";
    const changeSummary =
      input.changeSummary?.trim() ||
      (input.rescanArchitecture ? "Rescanned architecture from repository" : "Updated project brief");

    withTransaction(this.db, () => {
      this.db
        .prepare(
          `UPDATE projects
           SET root_path = ?, brief = ?, architecture = ?, architecture_source = ?,
               stack_json = ?, conventions_json = ?, version = ?, updated_at = ?
           WHERE name = ?`
        )
        .run(
          rootPath,
          brief,
          architecture,
          architectureSource,
          JSON.stringify(stack),
          JSON.stringify(conventions),
          nextVersion,
          now,
          current.name
        );

      insertRevision(this.db, {
        project: current.name,
        entityType: "project_brief",
        entityId: current.name,
        entityLabel: current.name,
        version: nextVersion,
        changeSummary,
        recordedBy,
        snapshot: buildProjectSnapshot({
          brief,
          architecture,
          architectureSource,
          stack,
          conventions,
          rootPath,
        }),
        createdAt: now,
      });
    });

    return this.requireProject(current.name);
  }

  getProjectBrief(project: string): ProjectBriefResult {
    const proj = this.requireProject(project);
    const allRows = this.db
      .prepare(`SELECT * FROM decisions WHERE project = ? ORDER BY code ASC`)
      .all(project) as unknown as RawDecisionRow[];
    const allDecisions = this.loadDecisionRecords(allRows);

    const activeDecisions = allDecisions
      .filter((d) => d.status === "active")
      .sort((a, b) => {
        const diff = strengthOrder(a.strength) - strengthOrder(b.strength);
        return diff !== 0 ? diff : a.code.localeCompare(b.code);
      });

    const driftedDecisions = allDecisions
      .filter((d) => d.status === "drifted")
      .sort((a, b) => a.code.localeCompare(b.code));

    const summaryRows = this.db
      .prepare(`SELECT * FROM module_summaries WHERE project = ? ORDER BY path ASC`)
      .all(project) as unknown as RawSummaryRow[];

    return {
      project: proj,
      activeDecisions,
      driftedDecisions,
      moduleSummaries: summaryRows.map((r) => this.mapSummary(r)),
      stats: {
        activeCount: activeDecisions.length,
        driftedCount: driftedDecisions.length,
        totalCount: allDecisions.length,
        summaryCount: summaryRows.length,
      },
    };
  }

  async recordDecision(input: RecordDecisionInput): Promise<RecordDecisionResult> {
    this.assertWritable();
    const project = this.requireProject(input.project);
    const now = new Date().toISOString();

    const rawAnchors: CodeAnchorInput[] =
      input.anchors && input.anchors.length > 0 ? input.anchors : [{ type: "project" }];

    const warnings: AnchorWarning[] = [];
    const preparedAnchors = rawAnchors.map((a) => {
      if (a.type === "project") {
        return {
          id: crypto.randomUUID(),
          type: "project" as AnchorType,
          path: "",
          symbol: null,
          contentHash: null,
          startLine: null,
          endLine: null,
          lastVerifiedAt: now,
        };
      }

      if (!a.path) {
        throw new Error(`Anchor of type "${a.type}" requires a relative path.`);
      }
      const normPath = normalizeRelativePath(a.path);
      const symbol = a.type === "symbol" ? (a.symbol?.trim() || null) : null;
      if (a.type === "symbol" && !symbol) {
        throw new Error(`Anchor of type "symbol" requires a symbol name.`);
      }

      if (a.type === "glob") {
        return {
          id: crypto.randomUUID(),
          type: "glob" as AnchorType,
          path: normPath,
          symbol: null,
          contentHash: null,
          startLine: null,
          endLine: null,
          lastVerifiedAt: now,
        };
      }

      const hashInfo = computeAnchorHash(project.rootPath, { type: a.type, path: normPath, symbol });
      if (!hashInfo.found && hashInfo.reason) {
        warnings.push({
          type: a.type,
          path: normPath,
          symbol,
          reason: hashInfo.reason,
        });
      }

      return {
        id: crypto.randomUUID(),
        type: a.type,
        path: normPath,
        symbol,
        contentHash: hashInfo.hash,
        startLine: hashInfo.startLine,
        endLine: hashInfo.endLine,
        lastVerifiedAt: hashInfo.found ? now : null,
      };
    });

    const commitSha = getGitHeadSha(project.rootPath);
    const rejectedAlternatives = input.rejectedAlternatives ?? [];
    const constraints = input.constraints ?? [];
    const strength: DecisionStrength = input.strength ?? "preference";
    const revisitWhen = input.revisitWhen?.trim() ?? "";
    const tags = input.tags ?? [];
    const recordedBy = input.recordedBy?.trim() || "user";

    let createdCode = "";
    let createdId = "";

    withTransaction(this.db, () => {
      const seqRow = this.db
        .prepare(`SELECT next_decision_seq FROM projects WHERE name = ?`)
        .get(project.name) as { next_decision_seq: number };
      const seq = Number(seqRow.next_decision_seq);
      createdCode = formatDecisionCode(seq);
      createdId = `${project.name}:${createdCode}`;

      this.db
        .prepare(`UPDATE projects SET next_decision_seq = ?, updated_at = ? WHERE name = ?`)
        .run(seq + 1, now, project.name);

      this.db
        .prepare(
          `INSERT INTO decisions
           (id, project, code, title, decision, rationale, rejected_alternatives_json,
            constraints_json, strength, revisit_when, status, superseded_by, tags_json,
            commit_sha, recorded_by, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          createdId,
          project.name,
          createdCode,
          input.title.trim(),
          input.decision.trim(),
          input.rationale.trim(),
          JSON.stringify(rejectedAlternatives),
          JSON.stringify(constraints),
          strength,
          revisitWhen,
          JSON.stringify(tags),
          commitSha,
          recordedBy,
          now,
          now
        );

      const insertAnchor = this.db.prepare(
        `INSERT INTO code_anchors
         (id, decision_id, project, anchor_type, path, symbol, content_hash, start_line, end_line, last_verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const anchor of preparedAnchors) {
        insertAnchor.run(
          anchor.id,
          createdId,
          project.name,
          anchor.type,
          anchor.path,
          anchor.symbol,
          anchor.contentHash,
          anchor.startLine,
          anchor.endLine,
          anchor.lastVerifiedAt
        );
      }

      insertRevision(this.db, {
        project: project.name,
        entityType: "decision",
        entityId: createdId,
        entityLabel: createdCode,
        version: 1,
        changeSummary: input.supersedes ? `Created (supersedes ${input.supersedes})` : "Created decision",
        recordedBy,
        snapshot: buildDecisionSnapshot({
          code: createdCode,
          title: input.title.trim(),
          decision: input.decision.trim(),
          rationale: input.rationale.trim(),
          rejectedAlternatives,
          constraints,
          strength,
          revisitWhen,
          status: "active",
          supersededBy: null,
          tags,
          commitSha,
          anchors: preparedAnchors,
        }),
        createdAt: now,
      });

      const supersededIds = new Set<string>();
      const markSuperseded = (target: DecisionRecord) => {
        if (supersededIds.has(target.id)) return;
        supersededIds.add(target.id);
        const targetNextVersion = target.version + 1;
        this.db
          .prepare(
            `UPDATE decisions SET status = 'superseded', superseded_by = ?, version = ?, updated_at = ? WHERE id = ?`
          )
          .run(createdCode, targetNextVersion, now, target.id);
        insertRevision(this.db, {
          project: project.name,
          entityType: "decision",
          entityId: target.id,
          entityLabel: target.code,
          version: targetNextVersion,
          changeSummary: `Superseded by ${createdCode}`,
          recordedBy,
          snapshot: buildDecisionSnapshot({
            ...target,
            status: "superseded",
            supersededBy: createdCode,
          }),
          createdAt: now,
        });
      };

      if (input.supersedes) {
        const target = this.getDecisionByCode(project.name, input.supersedes);
        if (!target) {
          throw new Error(`Cannot supersede unknown decision "${input.supersedes}" in project "${project.name}".`);
        }
        markSuperseded(target);
        this.db
          .prepare(
            `INSERT OR IGNORE INTO decision_links (from_id, to_id, relation, created_at)
             VALUES (?, ?, 'SUPERSEDES', ?)`
          )
          .run(createdId, target.id, now);
      }

      if (input.links && input.links.length > 0) {
        const insertLink = this.db.prepare(
          `INSERT OR IGNORE INTO decision_links (from_id, to_id, relation, created_at)
           VALUES (?, ?, ?, ?)`
        );
        for (const link of input.links) {
          const target = this.getDecisionByCode(project.name, link.targetCode);
          if (!target) {
            throw new Error(`Cannot link to unknown decision "${link.targetCode}" in project "${project.name}".`);
          }
          insertLink.run(createdId, target.id, link.relation, now);
          if (link.relation === "SUPERSEDES") {
            markSuperseded(target);
          }
        }
      }

      const ftsPayload = decisionSearchText({
        code: createdCode,
        title: input.title.trim(),
        decision: input.decision.trim(),
        rationale: input.rationale.trim(),
        rejectedAlternatives,
        constraints,
        revisitWhen,
        tags,
        anchors: preparedAnchors,
      });
      syncFtsEntry(this.db, {
        project: project.name,
        entityType: "decision",
        entityId: createdId,
        ...ftsPayload,
      });
    });

    // Optional embedding outside write transaction so slow/offline Ollama never locks SQLite
    const ftsText = decisionSearchText({
      code: createdCode,
      title: input.title.trim(),
      decision: input.decision.trim(),
      rationale: input.rationale.trim(),
      rejectedAlternatives,
      constraints,
      revisitWhen,
      tags,
      anchors: preparedAnchors,
    });
    const vec = await this.embeddings.embed(`${ftsText.title}\n${ftsText.body}\n${ftsText.tags}`);
    if (vec) {
      this.db
        .prepare(`UPDATE decisions SET embedding = ?, embedding_model = ? WHERE id = ?`)
        .run(float32ToBuffer(vec), this.embeddings.model, createdId);
    }

    const saved = this.getDecisionByCode(project.name, createdCode)!;
    return { decision: saved, warnings };
  }

  async updateDecision(input: UpdateDecisionInput): Promise<{ decision: DecisionRecord; warnings: AnchorWarning[] }> {
    this.assertWritable();
    const project = this.requireProject(input.project);
    const existing = this.getDecisionByCode(project.name, input.code);
    if (!existing) {
      throw new Error(`Decision "${input.code}" not found in project "${project.name}".`);
    }

    const now = new Date().toISOString();
    const warnings: AnchorWarning[] = [];
    const author = input.recordedBy?.trim() || "user";

    const updatedTitle = input.title !== undefined ? input.title.trim() : existing.title;
    const updatedDecision = input.decision !== undefined ? input.decision.trim() : existing.decision;
    const baseRationale = input.rationale !== undefined ? input.rationale.trim() : existing.rationale;
    const updatedRationale = input.note
      ? `${baseRationale}\n\n[Note ${now.slice(0, 10)} by ${author}]: ${input.note.trim()}`
      : baseRationale;
    const updatedRejected =
      input.rejectedAlternatives !== undefined ? input.rejectedAlternatives : existing.rejectedAlternatives;
    const updatedConstraints =
      input.constraints !== undefined ? input.constraints : existing.constraints;
    const updatedTags = input.tags !== undefined ? input.tags : existing.tags;
    const updatedStrength = input.strength ?? existing.strength;
    const updatedRevisitWhen =
      input.revisitWhen !== undefined ? input.revisitWhen.trim() : existing.revisitWhen;
    let updatedStatus: DecisionStatus = input.status ?? existing.status;

    const preparedNewAnchors =
      input.anchors !== undefined
        ? (input.anchors.length > 0 ? input.anchors : [{ type: "project" as AnchorType }]).map((a) => {
            if (a.type === "project") {
              return {
                id: crypto.randomUUID(),
                type: "project" as AnchorType,
                path: "",
                symbol: null,
                contentHash: null,
                startLine: null,
                endLine: null,
                lastVerifiedAt: now,
              };
            }
            if (!a.path) {
              throw new Error(`Anchor of type "${a.type}" requires a relative path.`);
            }
            const normPath = normalizeRelativePath(a.path);
            const symbol = a.type === "symbol" ? a.symbol?.trim() || null : null;
            if (a.type === "symbol" && !symbol) {
              throw new Error(`Anchor of type "symbol" requires a symbol name.`);
            }
            if (a.type === "glob") {
              return {
                id: crypto.randomUUID(),
                type: "glob" as AnchorType,
                path: normPath,
                symbol: null,
                contentHash: null,
                startLine: null,
                endLine: null,
                lastVerifiedAt: now,
              };
            }
            const info = computeAnchorHash(project.rootPath, { type: a.type, path: normPath, symbol });
            if (!info.found && info.reason) {
              warnings.push({ type: a.type, path: normPath, symbol, reason: info.reason });
            }
            return {
              id: crypto.randomUUID(),
              type: a.type,
              path: normPath,
              symbol,
              contentHash: info.hash,
              startLine: info.startLine,
              endLine: info.endLine,
              lastVerifiedAt: info.found ? now : null,
            };
          })
        : null;

    const effectiveAnchorsForSnapshot: Array<{ type: AnchorType; path: string; symbol: string | null }> =
      preparedNewAnchors ?? existing.anchors;
    const nextVersion = existing.version + 1;
    const defaultSummary = input.reverifyAnchors
      ? "Re-verified anchors"
      : input.note
        ? "Appended rationale note"
        : input.status && input.status !== existing.status
          ? `Changed status to ${input.status}`
          : "Updated decision";
    const changeSummary = input.changeSummary?.trim() || defaultSummary;

    withTransaction(this.db, () => {
      if (preparedNewAnchors) {
        this.db.prepare(`DELETE FROM code_anchors WHERE decision_id = ?`).run(existing.id);
        const insertAnchor = this.db.prepare(
          `INSERT INTO code_anchors
           (id, decision_id, project, anchor_type, path, symbol, content_hash, start_line, end_line, last_verified_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const anchor of preparedNewAnchors) {
          insertAnchor.run(
            anchor.id,
            existing.id,
            project.name,
            anchor.type,
            anchor.path,
            anchor.symbol,
            anchor.contentHash,
            anchor.startLine,
            anchor.endLine,
            anchor.lastVerifiedAt
          );
        }
      } else if (input.reverifyAnchors) {
        for (const anchor of existing.anchors) {
          if (anchor.type !== "file" && anchor.type !== "symbol") continue;
          const info = computeAnchorHash(project.rootPath, {
            type: anchor.type,
            path: anchor.path,
            symbol: anchor.symbol,
          });
          if (!info.found && info.reason) {
            warnings.push({
              type: anchor.type,
              path: anchor.path,
              symbol: anchor.symbol,
              reason: info.reason,
            });
          } else {
            this.db
              .prepare(
                `UPDATE code_anchors
                 SET content_hash = ?, start_line = ?, end_line = ?, last_verified_at = ?
                 WHERE id = ?`
              )
              .run(info.hash, info.startLine, info.endLine, now, anchor.id);
          }
        }
        if (input.status === undefined && existing.status === "drifted" && warnings.length === 0) {
          updatedStatus = "active";
        }
      }

      this.db
        .prepare(
          `UPDATE decisions
           SET title = ?, decision = ?, rationale = ?, rejected_alternatives_json = ?,
               constraints_json = ?, tags_json = ?, status = ?, strength = ?,
               revisit_when = ?, version = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          updatedTitle,
          updatedDecision,
          updatedRationale,
          JSON.stringify(updatedRejected),
          JSON.stringify(updatedConstraints),
          JSON.stringify(updatedTags),
          updatedStatus,
          updatedStrength,
          updatedRevisitWhen,
          nextVersion,
          now,
          existing.id
        );

      insertRevision(this.db, {
        project: project.name,
        entityType: "decision",
        entityId: existing.id,
        entityLabel: existing.code,
        version: nextVersion,
        changeSummary,
        recordedBy: author,
        snapshot: buildDecisionSnapshot({
          code: existing.code,
          title: updatedTitle,
          decision: updatedDecision,
          rationale: updatedRationale,
          rejectedAlternatives: updatedRejected,
          constraints: updatedConstraints,
          strength: updatedStrength,
          revisitWhen: updatedRevisitWhen,
          status: updatedStatus,
          supersededBy: existing.supersededBy,
          tags: updatedTags,
          commitSha: existing.commitSha,
          anchors: effectiveAnchorsForSnapshot,
        }),
        createdAt: now,
      });

      const ftsPayload = decisionSearchText({
        code: existing.code,
        title: updatedTitle,
        decision: updatedDecision,
        rationale: updatedRationale,
        rejectedAlternatives: updatedRejected,
        constraints: updatedConstraints,
        revisitWhen: updatedRevisitWhen,
        tags: updatedTags,
        anchors: effectiveAnchorsForSnapshot,
      });
      syncFtsEntry(this.db, {
        project: project.name,
        entityType: "decision",
        entityId: existing.id,
        ...ftsPayload,
      });
    });

    const textChanged =
      input.title !== undefined ||
      input.decision !== undefined ||
      input.rationale !== undefined ||
      input.rejectedAlternatives !== undefined ||
      input.constraints !== undefined ||
      input.tags !== undefined ||
      input.note !== undefined ||
      input.revisitWhen !== undefined ||
      input.anchors !== undefined;

    if (textChanged) {
      const ftsText = decisionSearchText({
        code: existing.code,
        title: updatedTitle,
        decision: updatedDecision,
        rationale: updatedRationale,
        rejectedAlternatives: updatedRejected,
        constraints: updatedConstraints,
        revisitWhen: updatedRevisitWhen,
        tags: updatedTags,
        anchors: effectiveAnchorsForSnapshot,
      });
      const vec = await this.embeddings.embed(`${ftsText.title}\n${ftsText.body}\n${ftsText.tags}`);
      if (vec) {
        this.db
          .prepare(`UPDATE decisions SET embedding = ?, embedding_model = ? WHERE id = ?`)
          .run(float32ToBuffer(vec), this.embeddings.model, existing.id);
      }
    }

    const updated = this.getDecisionByCode(project.name, existing.code)!;
    return { decision: updated, warnings };
  }

  getCodeContext(
    project: string,
    paths: string[],
    options: { symbol?: string; includeProjectWide?: boolean } = {}
  ): CodeContextResult {
    const proj = this.requireProject(project);
    const normalizedPaths = paths.map((p) => normalizeRelativePath(p));
    const includeProjectWide = options.includeProjectWide ?? true;
    const requestedSymbol = options.symbol?.trim() || null;

    const rows = this.db
      .prepare(
        `SELECT * FROM decisions
         WHERE project = ? AND status IN ('active', 'drifted')
         ORDER BY code ASC`
      )
      .all(project) as unknown as RawDecisionRow[];
    const decisions = this.loadDecisionRecords(rows);

    const matched: Array<CodeContextDecision & { priority: number }> = [];

    for (const d of decisions) {
      const reasons: string[] = [];
      const liveDrift: DriftItem[] = [];
      let bestPriority = 99;

      for (const anchor of d.anchors) {
        if (anchor.type === "project") {
          if (includeProjectWide) {
            reasons.push("project-wide");
            bestPriority = Math.min(bestPriority, 3);
          }
          continue;
        }

        if (anchor.type === "glob") {
          for (const target of normalizedPaths) {
            if (matchesGlob(target, anchor.path)) {
              reasons.push(`glob:${anchor.path}`);
              bestPriority = Math.min(bestPriority, 2);
              break;
            }
          }
          continue;
        }

        if (anchor.type === "file") {
          if (normalizedPaths.includes(anchor.path)) {
            reasons.push(`file:${anchor.path}`);
            bestPriority = Math.min(bestPriority, 1);
            const drift = this.checkSingleAnchorDrift(proj.rootPath, d, anchor);
            if (drift) liveDrift.push(drift);
          }
          continue;
        }

        if (anchor.type === "symbol") {
          if (normalizedPaths.includes(anchor.path)) {
            if (requestedSymbol && anchor.symbol === requestedSymbol) {
              reasons.push(`symbol:${anchor.path}::${anchor.symbol}`);
              bestPriority = Math.min(bestPriority, 0);
            } else {
              reasons.push(`file-symbol:${anchor.path}::${anchor.symbol ?? "?"}`);
              bestPriority = Math.min(bestPriority, requestedSymbol ? 1.5 : 0.5);
            }
            const drift = this.checkSingleAnchorDrift(proj.rootPath, d, anchor);
            if (drift) liveDrift.push(drift);
          }
        }
      }

      if (reasons.length > 0) {
        matched.push({
          decision: d,
          matchReasons: Array.from(new Set(reasons)),
          liveDrift,
          priority: bestPriority,
        });
      }
    }

    matched.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      const strengthDiff = strengthOrder(a.decision.strength) - strengthOrder(b.decision.strength);
      if (strengthDiff !== 0) return strengthDiff;
      return a.decision.code.localeCompare(b.decision.code);
    });

    const summaryRows = this.db
      .prepare(`SELECT * FROM module_summaries WHERE project = ? ORDER BY path ASC`)
      .all(project) as unknown as RawSummaryRow[];

    const moduleSummaries = summaryRows
      .map((r) => this.mapSummary(r))
      .filter((s) => normalizedPaths.some((target) => summaryCoversTarget(s.path, target)));

    const architectureExcerpt = proj.architecture
      ? proj.architecture.length > ARCHITECTURE_EXCERPT_CHARS
        ? `${proj.architecture.slice(0, ARCHITECTURE_EXCERPT_CHARS).trimEnd()}\n... (see get_project_brief for full architecture)`
        : proj.architecture
      : "";

    return {
      project: proj.name,
      paths: normalizedPaths,
      symbol: requestedSymbol,
      decisions: matched.map(({ priority: _priority, ...rest }) => rest),
      moduleSummaries,
      projectConventions: proj.conventions,
      architectureExcerpt,
    };
  }

  private checkSingleAnchorDrift(
    rootPath: string | null,
    decision: DecisionRecord,
    anchor: CodeAnchorRecord
  ): DriftItem | null {
    if (anchor.type !== "file" && anchor.type !== "symbol") return null;
    if (!rootPath) return null;

    const current = computeAnchorHash(rootPath, {
      type: anchor.type,
      path: anchor.path,
      symbol: anchor.symbol,
    });

    if (!current.found) {
      return {
        decisionCode: decision.code,
        title: decision.title,
        anchorId: anchor.id,
        anchorType: anchor.type,
        path: anchor.path,
        symbol: anchor.symbol,
        reason: current.reason ?? "file_missing",
        storedHash: anchor.contentHash,
        currentHash: null,
      };
    }

    if (anchor.contentHash && current.hash && anchor.contentHash !== current.hash) {
      return {
        decisionCode: decision.code,
        title: decision.title,
        anchorId: anchor.id,
        anchorType: anchor.type,
        path: anchor.path,
        symbol: anchor.symbol,
        reason: "changed",
        storedHash: anchor.contentHash,
        currentHash: current.hash,
      };
    }

    return null;
  }

  checkDrift(project: string, options: { persist?: boolean } = {}): DriftReport {
    const proj = this.requireProject(project);
    const persist = (options.persist ?? true) && !this.readOnly;

    const rows = this.db
      .prepare(
        `SELECT * FROM decisions
         WHERE project = ? AND status IN ('active', 'drifted')
         ORDER BY code ASC`
      )
      .all(project) as unknown as RawDecisionRow[];
    const decisions = this.loadDecisionRecords(rows);

    let checkedAnchors = 0;
    let okCount = 0;
    const drifted: DriftItem[] = [];
    const driftedDecisionIds = new Set<string>();

    for (const d of decisions) {
      for (const anchor of d.anchors) {
        if (anchor.type !== "file" && anchor.type !== "symbol") continue;
        checkedAnchors++;
        const item = this.checkSingleAnchorDrift(proj.rootPath, d, anchor);
        if (item) {
          drifted.push(item);
          driftedDecisionIds.add(d.id);
        } else {
          okCount++;
        }
      }
    }

    if (persist && driftedDecisionIds.size > 0) {
      const now = new Date().toISOString();
      withTransaction(this.db, () => {
        const stmt = this.db.prepare(
          `UPDATE decisions SET status = 'drifted', version = ?, updated_at = ? WHERE id = ? AND status = 'active'`
        );
        for (const id of driftedDecisionIds) {
          const target = decisions.find((d) => d.id === id);
          if (!target || target.status !== "active") continue;
          const nextVersion = target.version + 1;
          stmt.run(nextVersion, now, id);
          insertRevision(this.db, {
            project: proj.name,
            entityType: "decision",
            entityId: target.id,
            entityLabel: target.code,
            version: nextVersion,
            changeSummary: "Flagged drifted by anchor check",
            recordedBy: "system",
            snapshot: buildDecisionSnapshot({
              ...target,
              status: "drifted",
            }),
            createdAt: now,
          });
        }
      });
    }

    return {
      project: proj.name,
      checkedAnchors,
      okCount,
      drifted,
      persisted: persist,
    };
  }

  async searchMemory(
    project: string,
    query: string,
    options: { includeInactive?: boolean; limit?: number } = {}
  ): Promise<SearchResult[]> {
    this.requireProject(project);
    const limit = Math.max(1, Math.min(options.limit ?? 10, 50));
    const includeInactive = options.includeInactive ?? false;

    const ftsQuery = buildFtsQuery(query);
    const ftsRanks = new Map<string, { rank: number; entityType: "decision" | "summary"; entityId: string }>();

    if (ftsQuery) {
      const rows = this.db
        .prepare(
          `SELECT entity_type, entity_id, bm25(memory_fts) AS score
           FROM memory_fts
           WHERE project = ? AND memory_fts MATCH ?
           ORDER BY score ASC, entity_id ASC
           LIMIT ?`
        )
        .all(project, ftsQuery, limit * 4) as unknown as Array<{
        entity_type: "decision" | "summary";
        entity_id: string;
        score: number;
      }>;

      rows.forEach((r, idx) => {
        const key = `${r.entity_type}:${r.entity_id}`;
        ftsRanks.set(key, { rank: idx + 1, entityType: r.entity_type, entityId: r.entity_id });
      });
    }

    // Optional semantic vector ranking via Ollama
    const vectorRanks = new Map<string, { rank: number; entityType: "decision" | "summary"; entityId: string }>();
    const queryVec = await this.embeddings.embed(query);
    if (queryVec) {
      const candidates: Array<{ key: string; entityType: "decision" | "summary"; entityId: string; sim: number }> = [];

      const dRows = this.db
        .prepare(
          `SELECT id, embedding FROM decisions
           WHERE project = ? AND embedding IS NOT NULL AND embedding_model = ?`
        )
        .all(project, this.embeddings.model) as unknown as Array<{ id: string; embedding: Uint8Array }>;

      for (const r of dRows) {
        const sim = cosineSimilarity(queryVec, bufferToFloat32(r.embedding));
        if (sim > 0) {
          candidates.push({ key: `decision:${r.id}`, entityType: "decision", entityId: r.id, sim });
        }
      }

      const sRows = this.db
        .prepare(
          `SELECT id, embedding FROM module_summaries
           WHERE project = ? AND embedding IS NOT NULL AND embedding_model = ?`
        )
        .all(project, this.embeddings.model) as unknown as Array<{ id: string; embedding: Uint8Array }>;

      for (const r of sRows) {
        const sim = cosineSimilarity(queryVec, bufferToFloat32(r.embedding));
        if (sim > 0) {
          candidates.push({ key: `summary:${r.id}`, entityType: "summary", entityId: r.id, sim });
        }
      }

      candidates.sort((a, b) => (b.sim !== a.sim ? b.sim - a.sim : a.entityId.localeCompare(b.entityId)));
      candidates.slice(0, limit * 4).forEach((c, idx) => {
        vectorRanks.set(c.key, { rank: idx + 1, entityType: c.entityType, entityId: c.entityId });
      });
    }

    const allKeys = new Set<string>([...ftsRanks.keys(), ...vectorRanks.keys()]);
    if (allKeys.size === 0) return [];

    const decisionIds: string[] = [];
    const summaryIds: string[] = [];
    for (const key of allKeys) {
      const meta = ftsRanks.get(key) ?? vectorRanks.get(key)!;
      if (meta.entityType === "decision") decisionIds.push(meta.entityId);
      else summaryIds.push(meta.entityId);
    }

    const decisionMap = new Map<string, DecisionRecord>();
    if (decisionIds.length > 0) {
      const placeholders = decisionIds.map(() => "?").join(",");
      const dRows = this.db
        .prepare(`SELECT * FROM decisions WHERE id IN (${placeholders})`)
        .all(...decisionIds) as unknown as RawDecisionRow[];
      for (const d of this.loadDecisionRecords(dRows)) {
        decisionMap.set(d.id, d);
      }
    }

    const summaryMap = new Map<string, ModuleSummaryRecord>();
    if (summaryIds.length > 0) {
      const placeholders = summaryIds.map(() => "?").join(",");
      const sRows = this.db
        .prepare(`SELECT * FROM module_summaries WHERE id IN (${placeholders})`)
        .all(...summaryIds) as unknown as RawSummaryRow[];
      for (const r of sRows) {
        const mapped = this.mapSummary(r);
        summaryMap.set(mapped.id, mapped);
      }
    }

    const results: SearchResult[] = [];
    for (const key of allKeys) {
      const ftsEntry = ftsRanks.get(key);
      const vecEntry = vectorRanks.get(key);
      const meta = ftsEntry ?? vecEntry!;

      const score =
        (ftsEntry ? 1 / (RRF_K + ftsEntry.rank) : 0) +
        (vecEntry ? 1 / (RRF_K + vecEntry.rank) : 0);

      if (meta.entityType === "decision") {
        const d = decisionMap.get(meta.entityId);
        if (!d) continue;
        if (!includeInactive && (d.status === "superseded" || d.status === "deprecated")) continue;
        results.push({
          entityType: "decision",
          entityId: d.id,
          score,
          ftsRank: ftsEntry?.rank ?? null,
          vectorRank: vecEntry?.rank ?? null,
          title: `${d.code}: ${d.title}`,
          snippet: snippetOf(`${d.decision} — ${d.rationale}`),
          decision: d,
        });
      } else {
        const s = summaryMap.get(meta.entityId);
        if (!s) continue;
        results.push({
          entityType: "summary",
          entityId: s.id,
          score,
          ftsRank: ftsEntry?.rank ?? null,
          vectorRank: vecEntry?.rank ?? null,
          title: `Module: ${s.path}`,
          snippet: snippetOf(s.summary),
          summary: s,
        });
      }
    }

    results.sort((a, b) => {
      if (Math.abs(b.score - a.score) > 1e-12) return b.score - a.score;
      return a.entityId.localeCompare(b.entityId);
    });

    return results.slice(0, limit);
  }

  listDecisions(
    project: string,
    options: { status?: DecisionStatus; strength?: DecisionStrength; pathPrefix?: string; limit?: number } = {}
  ): DecisionRecord[] {
    this.requireProject(project);
    const clauses: string[] = ["project = ?"];
    const params: Array<string | number> = [project];

    if (options.status) {
      clauses.push("status = ?");
      params.push(options.status);
    }
    if (options.strength) {
      clauses.push("strength = ?");
      params.push(options.strength);
    }

    const rows = this.db
      .prepare(`SELECT * FROM decisions WHERE ${clauses.join(" AND ")} ORDER BY code ASC`)
      .all(...params) as unknown as RawDecisionRow[];

    let decisions = this.loadDecisionRecords(rows);
    if (options.pathPrefix) {
      const prefix = normalizeRelativePath(options.pathPrefix);
      decisions = decisions.filter((d) =>
        d.anchors.some(
          (a) =>
            a.path === prefix ||
            a.path.startsWith(`${prefix}/`) ||
            (a.type === "glob" && matchesGlob(prefix, a.path))
        )
      );
    }

    if (options.limit && options.limit > 0) {
      decisions = decisions.slice(0, options.limit);
    }

    return decisions;
  }

  async saveModuleSummary(input: SaveModuleSummaryInput): Promise<ModuleSummaryRecord> {
    this.assertWritable();
    const project = this.requireProject(input.project);
    const normPath = normalizeSummaryPath(input.path);
    const now = new Date().toISOString();
    const keySymbols = input.keySymbols ?? [];
    const recordedBy = input.recordedBy?.trim() || "user";

    let contentHash: string | null = null;
    if (project.rootPath && normPath !== ".") {
      try {
        const abs = resolveSafeFilePath(project.rootPath, normPath);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          contentHash = sha256Hex(fs.readFileSync(abs, "utf-8"));
        }
      } catch {
        // non-file or inaccessible path; skip hash
      }
    }

    const id = `${project.name}:summary:${normPath}`;
    withTransaction(this.db, () => {
      const existing = this.db
        .prepare(`SELECT version FROM module_summaries WHERE project = ? AND path = ?`)
        .get(project.name, normPath) as { version: number } | undefined;
      const nextVersion = existing ? Number(existing.version ?? 1) + 1 : 1;

      this.db
        .prepare(
          `INSERT INTO module_summaries
           (id, project, path, summary, key_symbols_json, content_hash, recorded_by, version, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(project, path) DO UPDATE SET
             summary = excluded.summary,
             key_symbols_json = excluded.key_symbols_json,
             content_hash = excluded.content_hash,
             recorded_by = excluded.recorded_by,
             version = excluded.version,
             updated_at = excluded.updated_at`
        )
        .run(
          id,
          project.name,
          normPath,
          input.summary.trim(),
          JSON.stringify(keySymbols),
          contentHash,
          recordedBy,
          nextVersion,
          now
        );

      insertRevision(this.db, {
        project: project.name,
        entityType: "summary",
        entityId: id,
        entityLabel: normPath,
        version: nextVersion,
        changeSummary:
          input.changeSummary?.trim() || (existing ? "Updated module summary" : "Created module summary"),
        recordedBy,
        snapshot: buildSummarySnapshot({
          path: normPath,
          summary: input.summary.trim(),
          keySymbols,
        }),
        createdAt: now,
      });

      syncFtsEntry(this.db, {
        project: project.name,
        entityType: "summary",
        entityId: id,
        title: `Module ${normPath}`,
        body: [
          input.summary.trim(),
          keySymbols.length ? `Key symbols: ${keySymbols.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        tags: keySymbols.join(" "),
      });
    });

    const vec = await this.embeddings.embed(
      `Module ${normPath}\n${input.summary.trim()}\n${keySymbols.join(", ")}`
    );
    if (vec) {
      this.db
        .prepare(`UPDATE module_summaries SET embedding = ?, embedding_model = ? WHERE id = ?`)
        .run(float32ToBuffer(vec), this.embeddings.model, id);
    }

    const saved = this.db
      .prepare(`SELECT * FROM module_summaries WHERE project = ? AND path = ?`)
      .get(project.name, normPath) as unknown as RawSummaryRow;
    return this.mapSummary(saved);
  }

  private resolveRevisionEntity(
    project: string,
    entityType: RevisionEntityType,
    entityRef?: string
  ): { entityId: string; entityLabel: string } {
    if (entityType === "project_brief") {
      return { entityId: project, entityLabel: project };
    }
    if (entityType === "decision") {
      if (!entityRef?.trim()) {
        throw new Error("entityRef (decision code, e.g. DEC-001) is required for decision history.");
      }
      const existing = this.getDecisionByCode(project, entityRef);
      if (!existing) {
        throw new Error(`Decision "${entityRef}" not found in project "${project}".`);
      }
      return { entityId: existing.id, entityLabel: existing.code };
    }
    if (!entityRef?.trim()) {
      throw new Error("entityRef (module path) is required for summary history.");
    }
    const normPath = normalizeSummaryPath(entityRef);
    return { entityId: `${project}:summary:${normPath}`, entityLabel: normPath };
  }

  getHistory(
    project: string,
    entityType: RevisionEntityType,
    entityRef?: string
  ): RevisionRecord[] {
    this.requireProject(project);
    const { entityId } = this.resolveRevisionEntity(project, entityType, entityRef);

    const rows = this.db
      .prepare(
        `SELECT * FROM revisions
         WHERE project = ? AND entity_type = ? AND entity_id = ?
         ORDER BY version ASC`
      )
      .all(project, entityType, entityId) as unknown as RawRevisionRow[];

    let prevSnapshot: Record<string, unknown> | null = null;
    const records: RevisionRecord[] = rows.map((row) => {
      const snapshot = JSON.parse(row.snapshot_json) as Record<string, unknown>;
      const diffs = computeSnapshotDiff(prevSnapshot, snapshot);
      prevSnapshot = snapshot;
      return {
        id: row.id,
        project: row.project,
        entityType: row.entity_type,
        entityId: row.entity_id,
        entityLabel: row.entity_label,
        version: Number(row.version),
        changeSummary: row.change_summary,
        recordedBy: row.recorded_by,
        snapshot,
        diffs,
        createdAt: row.created_at,
      };
    });

    return records.reverse();
  }

  async restoreVersion(
    project: string,
    entityType: RevisionEntityType,
    entityRef: string | undefined,
    targetVersion: number,
    recordedBy = "user"
  ): Promise<ProjectRecord | DecisionRecord | ModuleSummaryRecord> {
    this.assertWritable();
    this.requireProject(project);
    const { entityId } = this.resolveRevisionEntity(project, entityType, entityRef);

    const row = this.db
      .prepare(
        `SELECT * FROM revisions
         WHERE project = ? AND entity_type = ? AND entity_id = ? AND version = ?`
      )
      .get(project, entityType, entityId, targetVersion) as RawRevisionRow | undefined;

    if (!row) {
      throw new Error(`Version v${targetVersion} not found for ${entityType} "${entityRef ?? project}".`);
    }

    const snap = JSON.parse(row.snapshot_json) as Record<string, unknown>;
    const changeSummary = `Restored from v${targetVersion}`;

    if (entityType === "project_brief") {
      return this.updateProjectBrief({
        project,
        brief: String(snap.brief ?? ""),
        architecture: String(snap.architecture ?? ""),
        architectureSource: (snap.architectureSource as string | null | undefined) ?? null,
        stack: Array.isArray(snap.stack) ? (snap.stack as string[]) : [],
        conventions: Array.isArray(snap.conventions) ? (snap.conventions as string[]) : [],
        rootPath: typeof snap.rootPath === "string" ? snap.rootPath : undefined,
        changeSummary,
        recordedBy,
      });
    }

    if (entityType === "decision") {
      const code = String(snap.code ?? entityRef ?? "");
      const anchors = Array.isArray(snap.anchors)
        ? (snap.anchors as Array<{ type: AnchorType; path?: string; symbol?: string | null }>).map((a) => ({
            type: a.type,
            path: a.path || undefined,
            symbol: a.symbol || undefined,
          }))
        : undefined;
      const res = await this.updateDecision({
        project,
        code,
        title: String(snap.title ?? ""),
        decision: String(snap.decision ?? ""),
        rationale: String(snap.rationale ?? ""),
        rejectedAlternatives: Array.isArray(snap.rejectedAlternatives)
          ? (snap.rejectedAlternatives as string[])
          : [],
        constraints: Array.isArray(snap.constraints) ? (snap.constraints as string[]) : [],
        strength: (snap.strength as DecisionStrength) ?? "preference",
        revisitWhen: String(snap.revisitWhen ?? ""),
        status: (snap.status as DecisionStatus) ?? "active",
        tags: Array.isArray(snap.tags) ? (snap.tags as string[]) : [],
        anchors,
        changeSummary,
        recordedBy,
      });
      return res.decision;
    }

    return this.saveModuleSummary({
      project,
      path: String(snap.path ?? entityRef ?? "."),
      summary: String(snap.summary ?? ""),
      keySymbols: Array.isArray(snap.keySymbols) ? (snap.keySymbols as string[]) : [],
      changeSummary,
      recordedBy,
    });
  }

  resolveExportPath(project: ProjectRecord, customPath?: string): string {
    const target = customPath?.trim()
      ? path.resolve(customPath.trim())
      : path.join(this.exportDir, sanitizeProjectNameForPath(project.name), "decisions.json");

    if (project.rootPath && isPathInsideDir(target, project.rootPath)) {
      throw new Error(
        `Refusing to write export inside project repository (${project.rootPath}). ` +
          `Choose a path outside the repo (default: ${this.exportDir}).`
      );
    }

    return target;
  }

  exportProject(projectName: string, exportPath?: string): { path: string; decisionCount: number; summaryCount: number } {
    const project = this.requireProject(projectName);
    const targetPath = this.resolveExportPath(project, exportPath);

    const decisionRows = this.db
      .prepare(`SELECT * FROM decisions WHERE project = ? ORDER BY code ASC`)
      .all(project.name) as unknown as RawDecisionRow[];
    const decisions = this.loadDecisionRecords(decisionRows);

    const linkRows = this.db
      .prepare(
        `SELECT df.code AS from_code, dt.code AS to_code, l.relation, l.created_at
         FROM decision_links l
         JOIN decisions df ON df.id = l.from_id
         JOIN decisions dt ON dt.id = l.to_id
         WHERE df.project = ? AND dt.project = ?
         ORDER BY df.code ASC, dt.code ASC, l.relation ASC`
      )
      .all(project.name, project.name) as unknown as Array<{
      from_code: string;
      to_code: string;
      relation: DecisionRelation;
      created_at: string;
    }>;

    const summaryRows = this.db
      .prepare(`SELECT * FROM module_summaries WHERE project = ? ORDER BY path ASC`)
      .all(project.name) as unknown as RawSummaryRow[];

    const revisionRows = this.db
      .prepare(
        `SELECT * FROM revisions
         WHERE project = ?
         ORDER BY entity_type ASC, entity_id ASC, version ASC`
      )
      .all(project.name) as unknown as RawRevisionRow[];

    const snapshot: ProjectExportSnapshot = {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      project: {
        name: project.name,
        rootPath: project.rootPath,
        brief: project.brief,
        architecture: project.architecture,
        architectureSource: project.architectureSource,
        stack: project.stack,
        conventions: project.conventions,
        nextDecisionSeq: project.nextDecisionSeq,
        version: project.version,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
      },
      decisions: decisions.map((d) => ({
        id: d.id,
        code: d.code,
        title: d.title,
        decision: d.decision,
        rationale: d.rationale,
        rejectedAlternatives: d.rejectedAlternatives,
        constraints: d.constraints,
        strength: d.strength,
        revisitWhen: d.revisitWhen,
        status: d.status,
        supersededBy: d.supersededBy,
        tags: d.tags,
        commitSha: d.commitSha,
        recordedBy: d.recordedBy,
        version: d.version,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        anchors: d.anchors.map((a) => ({
          id: a.id,
          type: a.type,
          path: a.path,
          symbol: a.symbol,
          contentHash: a.contentHash,
          startLine: a.startLine,
          endLine: a.endLine,
          lastVerifiedAt: a.lastVerifiedAt,
        })),
      })),
      links: linkRows.map((l) => ({
        fromCode: l.from_code,
        toCode: l.to_code,
        relation: l.relation,
        createdAt: l.created_at,
      })),
      moduleSummaries: summaryRows.map((r) => {
        const s = this.mapSummary(r);
        return {
          id: s.id,
          path: s.path,
          summary: s.summary,
          keySymbols: s.keySymbols,
          contentHash: s.contentHash,
          recordedBy: s.recordedBy,
          version: s.version,
          updatedAt: s.updatedAt,
        };
      }),
      revisions: revisionRows.map((r) => ({
        id: r.id,
        entityType: r.entity_type,
        entityId: r.entity_id,
        entityLabel: r.entity_label,
        version: Number(r.version),
        changeSummary: r.change_summary,
        recordedBy: r.recorded_by,
        snapshot: JSON.parse(r.snapshot_json) as Record<string, unknown>,
        createdAt: r.created_at,
      })),
    };

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf-8");

    return {
      path: targetPath,
      decisionCount: snapshot.decisions.length,
      summaryCount: snapshot.moduleSummaries.length,
    };
  }

  importProject(projectName: string, importPath?: string): { path: string; decisionCount: number; summaryCount: number } {
    this.assertWritable();
    const targetPath = importPath?.trim()
      ? path.resolve(importPath.trim())
      : path.join(this.exportDir, sanitizeProjectNameForPath(projectName), "decisions.json");

    if (!fs.existsSync(targetPath)) {
      throw new Error(`Export file not found: ${targetPath}`);
    }

    const raw = JSON.parse(fs.readFileSync(targetPath, "utf-8")) as ProjectExportSnapshot;
    if ((raw.schemaVersion !== 1 && raw.schemaVersion !== 2) || !raw.project || !Array.isArray(raw.decisions)) {
      throw new Error(`Invalid Memoria export snapshot format in ${targetPath}`);
    }

    const name = projectName.trim() || raw.project.name;
    let maxSeq = Number(raw.project.nextDecisionSeq || 1);
    for (const d of raw.decisions) {
      const seq = parseDecisionSeq(d.code);
      if (seq !== null && seq + 1 > maxSeq) maxSeq = seq + 1;
    }

    withTransaction(this.db, () => {
      const existing = this.db
        .prepare(`SELECT next_decision_seq FROM projects WHERE name = ?`)
        .get(name) as { next_decision_seq: number } | undefined;
      const finalSeq = Math.max(maxSeq, Number(existing?.next_decision_seq ?? 1));
      const projectVersion = Number(raw.project.version ?? 1);

      this.db
        .prepare(
          `INSERT INTO projects
           (name, root_path, brief, architecture, architecture_source, stack_json, conventions_json,
            next_decision_seq, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(name) DO UPDATE SET
             root_path = COALESCE(excluded.root_path, projects.root_path),
             brief = excluded.brief,
             architecture = excluded.architecture,
             architecture_source = excluded.architecture_source,
             stack_json = excluded.stack_json,
             conventions_json = excluded.conventions_json,
             next_decision_seq = ?,
             version = excluded.version,
             updated_at = excluded.updated_at`
        )
        .run(
          name,
          raw.project.rootPath,
          raw.project.brief,
          raw.project.architecture,
          raw.project.architectureSource,
          JSON.stringify(raw.project.stack ?? []),
          JSON.stringify(raw.project.conventions ?? []),
          finalSeq,
          projectVersion,
          raw.project.createdAt,
          raw.project.updatedAt,
          finalSeq
        );

      clearProjectFts(this.db, name);

      const codeToId = new Map<string, string>();
      const upsertDecision = this.db.prepare(
        `INSERT INTO decisions
         (id, project, code, title, decision, rationale, rejected_alternatives_json,
          constraints_json, strength, revisit_when, status, superseded_by, tags_json,
          commit_sha, recorded_by, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project, code) DO UPDATE SET
           title = excluded.title,
           decision = excluded.decision,
           rationale = excluded.rationale,
           rejected_alternatives_json = excluded.rejected_alternatives_json,
           constraints_json = excluded.constraints_json,
           strength = excluded.strength,
           revisit_when = excluded.revisit_when,
           status = excluded.status,
           superseded_by = excluded.superseded_by,
           tags_json = excluded.tags_json,
           commit_sha = excluded.commit_sha,
           recorded_by = excluded.recorded_by,
           version = excluded.version,
           updated_at = excluded.updated_at`
      );

      const deleteAnchors = this.db.prepare(`DELETE FROM code_anchors WHERE decision_id = ?`);
      const insertAnchor = this.db.prepare(
        `INSERT INTO code_anchors
         (id, decision_id, project, anchor_type, path, symbol, content_hash, start_line, end_line, last_verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const d of raw.decisions) {
        const decisionId = `${name}:${d.code}`;
        codeToId.set(d.code, decisionId);

        upsertDecision.run(
          decisionId,
          name,
          d.code,
          d.title,
          d.decision,
          d.rationale,
          JSON.stringify(d.rejectedAlternatives ?? []),
          JSON.stringify(d.constraints ?? []),
          d.strength ?? "preference",
          d.revisitWhen ?? "",
          d.status ?? "active",
          d.supersededBy ?? null,
          JSON.stringify(d.tags ?? []),
          d.commitSha ?? null,
          d.recordedBy ?? "user",
          Number(d.version ?? 1),
          d.createdAt,
          d.updatedAt
        );

        deleteAnchors.run(decisionId);
        for (const a of d.anchors ?? []) {
          insertAnchor.run(
            `${decisionId}:${a.id}`,
            decisionId,
            name,
            a.type,
            a.path,
            a.symbol ?? null,
            a.contentHash ?? null,
            a.startLine ?? null,
            a.endLine ?? null,
            a.lastVerifiedAt ?? null
          );
        }

        const ftsPayload = decisionSearchText({
          code: d.code,
          title: d.title,
          decision: d.decision,
          rationale: d.rationale,
          rejectedAlternatives: d.rejectedAlternatives ?? [],
          constraints: d.constraints ?? [],
          revisitWhen: d.revisitWhen ?? "",
          tags: d.tags ?? [],
          anchors: d.anchors ?? [],
        });
        syncFtsEntry(this.db, {
          project: name,
          entityType: "decision",
          entityId: decisionId,
          ...ftsPayload,
        });
      }

      const insertLink = this.db.prepare(
        `INSERT OR IGNORE INTO decision_links (from_id, to_id, relation, created_at)
         VALUES (?, ?, ?, ?)`
      );
      for (const link of raw.links ?? []) {
        const fromId = codeToId.get(link.fromCode);
        const toId = codeToId.get(link.toCode);
        if (fromId && toId) {
          insertLink.run(fromId, toId, link.relation, link.createdAt);
        }
      }

      const upsertSummary = this.db.prepare(
        `INSERT INTO module_summaries
         (id, project, path, summary, key_symbols_json, content_hash, recorded_by, version, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project, path) DO UPDATE SET
           summary = excluded.summary,
           key_symbols_json = excluded.key_symbols_json,
           content_hash = excluded.content_hash,
           recorded_by = excluded.recorded_by,
           version = excluded.version,
           updated_at = excluded.updated_at`
      );
      for (const s of raw.moduleSummaries ?? []) {
        const summaryId = `${name}:summary:${s.path}`;
        upsertSummary.run(
          summaryId,
          name,
          s.path,
          s.summary,
          JSON.stringify(s.keySymbols ?? []),
          s.contentHash ?? null,
          s.recordedBy ?? "user",
          Number(s.version ?? 1),
          s.updatedAt
        );
        syncFtsEntry(this.db, {
          project: name,
          entityType: "summary",
          entityId: summaryId,
          title: `Module ${s.path}`,
          body: [s.summary, s.keySymbols?.length ? `Key symbols: ${s.keySymbols.join(", ")}` : ""]
            .filter(Boolean)
            .join("\n"),
          tags: (s.keySymbols ?? []).join(" "),
        });
      }

      // Restore revision history if present (schema v2), or synthesize v1 revisions (schema v1)
      this.db.prepare(`DELETE FROM revisions WHERE project = ?`).run(name);
      if (Array.isArray(raw.revisions) && raw.revisions.length > 0) {
        for (const rev of raw.revisions) {
          let mappedEntityId = rev.entityId;
          if (rev.entityType === "project_brief") {
            mappedEntityId = name;
          } else if (rev.entityType === "decision") {
            mappedEntityId = `${name}:${rev.entityLabel}`;
          } else if (rev.entityType === "summary") {
            mappedEntityId = `${name}:summary:${rev.entityLabel}`;
          }
          insertRevision(this.db, {
            id: `${mappedEntityId}:v${rev.version}`,
            project: name,
            entityType: rev.entityType,
            entityId: mappedEntityId,
            entityLabel: rev.entityLabel,
            version: Number(rev.version),
            changeSummary: rev.changeSummary ?? "",
            recordedBy: rev.recordedBy ?? "user",
            snapshot: rev.snapshot ?? {},
            createdAt: rev.createdAt,
          });
        }
      } else {
        insertRevision(this.db, {
          id: `${name}:brief:v${projectVersion}`,
          project: name,
          entityType: "project_brief",
          entityId: name,
          entityLabel: name,
          version: projectVersion,
          changeSummary: "Imported snapshot",
          recordedBy: "import",
          snapshot: buildProjectSnapshot({
            brief: raw.project.brief,
            architecture: raw.project.architecture,
            architectureSource: raw.project.architectureSource,
            stack: raw.project.stack ?? [],
            conventions: raw.project.conventions ?? [],
            rootPath: raw.project.rootPath,
          }),
          createdAt: raw.project.updatedAt,
        });
        for (const d of raw.decisions) {
          const decisionId = `${name}:${d.code}`;
          const ver = Number(d.version ?? 1);
          insertRevision(this.db, {
            id: `${decisionId}:v${ver}`,
            project: name,
            entityType: "decision",
            entityId: decisionId,
            entityLabel: d.code,
            version: ver,
            changeSummary: "Imported snapshot",
            recordedBy: d.recordedBy ?? "import",
            snapshot: buildDecisionSnapshot({
              code: d.code,
              title: d.title,
              decision: d.decision,
              rationale: d.rationale,
              rejectedAlternatives: d.rejectedAlternatives ?? [],
              constraints: d.constraints ?? [],
              strength: d.strength ?? "preference",
              revisitWhen: d.revisitWhen ?? "",
              status: d.status ?? "active",
              supersededBy: d.supersededBy ?? null,
              tags: d.tags ?? [],
              commitSha: d.commitSha ?? null,
              anchors: (d.anchors ?? []).map((a) => ({
                type: a.type,
                path: a.path,
                symbol: a.symbol ?? null,
              })),
            }),
            createdAt: d.updatedAt,
          });
        }
        for (const s of raw.moduleSummaries ?? []) {
          const summaryId = `${name}:summary:${s.path}`;
          const ver = Number(s.version ?? 1);
          insertRevision(this.db, {
            id: `${summaryId}:v${ver}`,
            project: name,
            entityType: "summary",
            entityId: summaryId,
            entityLabel: s.path,
            version: ver,
            changeSummary: "Imported snapshot",
            recordedBy: s.recordedBy ?? "import",
            snapshot: buildSummarySnapshot({
              path: s.path,
              summary: s.summary,
              keySymbols: s.keySymbols ?? [],
            }),
            createdAt: s.updatedAt,
          });
        }
      }
    });

    return {
      path: targetPath,
      decisionCount: raw.decisions.length,
      summaryCount: (raw.moduleSummaries ?? []).length,
    };
  }
}
