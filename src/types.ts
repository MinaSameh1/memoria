export type DecisionStrength = "hard_constraint" | "preference" | "historical";

export type DecisionStatus = "active" | "superseded" | "drifted" | "deprecated";

export type AnchorType = "project" | "glob" | "file" | "symbol";

export type DecisionRelation = "SUPERSEDES" | "DEPENDS_ON" | "CONFLICTS_WITH" | "REFINES";

export type DriftReason = "changed" | "file_missing" | "symbol_not_found";

export type RevisionEntityType = "project_brief" | "decision" | "summary";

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

export interface ProjectSummaryStats {
  name: string;
  rootPath: string | null;
  activeDecisions: number;
  driftedDecisions: number;
  totalDecisions: number;
  moduleSummaries: number;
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

export interface DecisionLinkInput {
  targetCode: string;
  relation: DecisionRelation;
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

export interface DriftItem {
  decisionCode: string;
  title: string;
  anchorId: string;
  anchorType: AnchorType;
  path: string;
  symbol: string | null;
  reason: DriftReason;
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

export interface CodeContextDecision {
  decision: DecisionRecord;
  matchReasons: string[];
  liveDrift: DriftItem[];
}

export interface CodeContextResult {
  project: string;
  paths: string[];
  symbol: string | null;
  decisions: CodeContextDecision[];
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

export interface RecordDecisionResult {
  decision: DecisionRecord;
  warnings: AnchorWarning[];
}

export interface ProjectExportSnapshot {
  schemaVersion: 1 | 2;
  exportedAt: string;
  project: {
    name: string;
    rootPath: string | null;
    brief: string;
    architecture: string;
    architectureSource: string | null;
    stack: string[];
    conventions: string[];
    nextDecisionSeq: number;
    version?: number;
    createdAt: string;
    updatedAt: string;
  };
  decisions: Array<{
    id: string;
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
    version?: number;
    createdAt: string;
    updatedAt: string;
    anchors: Array<{
      id: string;
      type: AnchorType;
      path: string;
      symbol: string | null;
      contentHash: string | null;
      startLine: number | null;
      endLine: number | null;
      lastVerifiedAt: string | null;
    }>;
  }>;
  links: Array<{
    fromCode: string;
    toCode: string;
    relation: DecisionRelation;
    createdAt: string;
  }>;
  moduleSummaries: Array<{
    id: string;
    path: string;
    summary: string;
    keySymbols: string[];
    contentHash: string | null;
    recordedBy: string;
    version?: number;
    updatedAt: string;
  }>;
  revisions?: Array<{
    id: string;
    entityType: RevisionEntityType;
    entityId: string;
    entityLabel: string;
    version: number;
    changeSummary: string;
    recordedBy: string;
    snapshot: Record<string, unknown>;
    createdAt: string;
  }>;
}
