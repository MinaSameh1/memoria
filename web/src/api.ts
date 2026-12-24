export type DecisionStrength = "hard_constraint" | "preference" | "historical";
export type DecisionStatus = "active" | "superseded" | "drifted" | "deprecated";
export type AnchorType = "project" | "glob" | "file" | "symbol";
export type DecisionRelation = "SUPERSEDES" | "DEPENDS_ON" | "CONFLICTS_WITH" | "REFINES";
export type RevisionEntityType = "project_brief" | "decision" | "summary";

export interface HealthInfo {
  status: "ok";
  readOnly: boolean;
  dbPath: string;
  ollamaEnabled: boolean;
}

export interface ProjectSummaryStats {
  name: string;
  rootPath: string | null;
  activeDecisions: number;
  driftedDecisions: number;
  totalDecisions: number;
  moduleSummaries: number;
  updatedAt: string;
}

export interface ProjectRecord {
  name: string;
  rootPath: string | null;
  brief: string;
  architecture: string;
  architectureSource: string | null;
  stack: string[];
  conventions: string[];
  nextDecisionSeq: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CodeAnchorInput {
  type: AnchorType;
  path?: string;
  symbol?: string;
}

export interface CodeAnchorRecord {
  id: string;
  decisionId: string;
  project: string;
  type: AnchorType;
  path: string;
  symbol: string | null;
  contentHash: string | null;
  startLine: number | null;
  endLine: number | null;
  lastVerifiedAt: string | null;
}

export interface DecisionLinkRecord {
  fromCode: string;
  toCode: string;
  relation: DecisionRelation;
  direction: "outgoing" | "incoming";
  createdAt: string;
}

export interface DecisionRecord {
  id: string;
  project: string;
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
  recordedBy: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  anchors: CodeAnchorRecord[];
  links: DecisionLinkRecord[];
}

export interface ModuleSummaryRecord {
  id: string;
  project: string;
  path: string;
  summary: string;
  keySymbols: string[];
  contentHash: string | null;
  recordedBy: string;
  version: number;
  updatedAt: string;
}

export interface ProjectBriefResult {
  project: ProjectRecord;
  activeDecisions: DecisionRecord[];
  driftedDecisions: DecisionRecord[];
  moduleSummaries: ModuleSummaryRecord[];
  stats: {
    activeCount: number;
    driftedCount: number;
    totalCount: number;
    summaryCount: number;
  };
}

export interface RevisionFieldDiff {
  field: string;
  before: unknown;
  after: unknown;
}

export interface RevisionRecord {
  id: string;
  project: string;
  entityType: RevisionEntityType;
  entityId: string;
  entityLabel: string;
  version: number;
  changeSummary: string;
  recordedBy: string;
  snapshot: Record<string, unknown>;
  diffs: RevisionFieldDiff[];
  createdAt: string;
}

export interface DriftItem {
  decisionCode: string;
  title: string;
  anchorId: string;
  anchorType: AnchorType;
  path: string;
  symbol: string | null;
  reason: "changed" | "file_missing" | "symbol_not_found";
  storedHash: string | null;
  currentHash: string | null;
}

export interface DriftReport {
  project: string;
  checkedAnchors: number;
  okCount: number;
  drifted: DriftItem[];
  persisted: boolean;
}

export interface CodeContextResult {
  project: string;
  paths: string[];
  symbol: string | null;
  decisions: Array<{
    decision: DecisionRecord;
    matchReasons: string[];
    liveDrift: DriftItem[];
  }>;
  moduleSummaries: ModuleSummaryRecord[];
  projectConventions: string[];
  architectureExcerpt: string;
}

export interface SearchResult {
  entityType: "decision" | "summary";
  entityId: string;
  score: number;
  ftsRank: number | null;
  vectorRank: number | null;
  title: string;
  snippet: string;
  decision?: DecisionRecord;
  summary?: ModuleSummaryRecord;
}

export interface AnchorWarning {
  type: AnchorType;
  path: string;
  symbol: string | null;
  reason: string;
}

const API_KEY_STORAGE = "memoria_api_key";

export function getApiKey(): string {
  return localStorage.getItem(API_KEY_STORAGE) ?? "";
}

export function setApiKey(key: string): void {
  const trimmed = key.trim();
  if (trimmed) localStorage.setItem(API_KEY_STORAGE, trimmed);
  else localStorage.removeItem(API_KEY_STORAGE);
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const apiKey = getApiKey();
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }
  if (!res.ok) {
    const errMsg =
      typeof payload === "object" && payload && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (HTTP ${res.status})`;
    throw new Error(errMsg);
  }
  return payload as T;
}

export const api = {
  health: () => apiFetch<HealthInfo>("/health"),

  listProjects: () => apiFetch<{ projects: ProjectSummaryStats[] }>("/api/projects"),

  initProject: (body: {
    name: string;
    rootPath: string;
    brief?: string;
    architecture?: string;
    conventions?: string[];
  }) => apiFetch<{ project: ProjectRecord }>("/api/projects", { method: "POST", body: JSON.stringify(body) }),

  deleteProject: (project: string) =>
    apiFetch<{ deleted: { name: string; deletedDecisions: number; deletedSummaries: number } }>(
      `/api/projects/${encodeURIComponent(project)}`,
      { method: "DELETE" }
    ),

  getBrief: (project: string) =>
    apiFetch<ProjectBriefResult>(`/api/projects/${encodeURIComponent(project)}/brief`),

  updateBrief: (
    project: string,
    body: {
      brief?: string;
      architecture?: string;
      conventions?: string[];
      stack?: string[];
      rootPath?: string;
      rescanArchitecture?: boolean;
      changeSummary?: string;
      recordedBy?: string;
    }
  ) =>
    apiFetch<{ project: ProjectRecord }>(`/api/projects/${encodeURIComponent(project)}/brief`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  listDecisions: (project: string) =>
    apiFetch<{ project: string; decisions: DecisionRecord[] }>(
      `/api/projects/${encodeURIComponent(project)}/decisions`
    ),

  recordDecision: (
    project: string,
    body: {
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
      recordedBy?: string;
    }
  ) =>
    apiFetch<{ decision: DecisionRecord; warnings: AnchorWarning[] }>(
      `/api/projects/${encodeURIComponent(project)}/decisions`,
      { method: "POST", body: JSON.stringify(body) }
    ),

  updateDecision: (
    project: string,
    code: string,
    body: {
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
  ) =>
    apiFetch<{ decision: DecisionRecord; warnings: AnchorWarning[] }>(
      `/api/projects/${encodeURIComponent(project)}/decisions/${encodeURIComponent(code)}`,
      { method: "PATCH", body: JSON.stringify(body) }
    ),

  getCodeContext: (
    project: string,
    body: { paths: string[]; symbol?: string; includeProjectWide?: boolean }
  ) =>
    apiFetch<CodeContextResult>(`/api/projects/${encodeURIComponent(project)}/context`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  searchMemory: (
    project: string,
    body: { query: string; includeInactive?: boolean; limit?: number }
  ) =>
    apiFetch<{ project: string; query: string; results: SearchResult[] }>(
      `/api/projects/${encodeURIComponent(project)}/search`,
      { method: "POST", body: JSON.stringify(body) }
    ),

  checkDrift: (project: string, persist = true) =>
    apiFetch<DriftReport>(`/api/projects/${encodeURIComponent(project)}/drift`, {
      method: "POST",
      body: JSON.stringify({ persist }),
    }),

  saveSummary: (
    project: string,
    body: {
      path: string;
      summary: string;
      keySymbols?: string[];
      changeSummary?: string;
      recordedBy?: string;
    }
  ) =>
    apiFetch<{ summary: ModuleSummaryRecord }>(
      `/api/projects/${encodeURIComponent(project)}/summaries`,
      { method: "POST", body: JSON.stringify(body) }
    ),

  getHistory: (project: string, entityType: RevisionEntityType, entityRef?: string) => {
    const qs = new URLSearchParams({ entityType });
    if (entityRef) qs.set("entityRef", entityRef);
    return apiFetch<{ revisions: RevisionRecord[] }>(
      `/api/projects/${encodeURIComponent(project)}/history?${qs.toString()}`
    );
  },

  restoreVersion: (
    project: string,
    body: {
      entityType: RevisionEntityType;
      entityRef?: string;
      targetVersion: number;
      recordedBy?: string;
    }
  ) =>
    apiFetch<{ restored: unknown }>(`/api/projects/${encodeURIComponent(project)}/restore`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  exportProject: (project: string, exportPath?: string) =>
    apiFetch<{ path: string; decisionCount: number; summaryCount: number }>(
      `/api/projects/${encodeURIComponent(project)}/export`,
      { method: "POST", body: JSON.stringify(exportPath ? { exportPath } : {}) }
    ),

  importProject: (project: string, importPath?: string) =>
    apiFetch<{ path: string; decisionCount: number; summaryCount: number }>(
      `/api/projects/${encodeURIComponent(project)}/import`,
      { method: "POST", body: JSON.stringify(importPath ? { importPath } : {}) }
    ),
};
