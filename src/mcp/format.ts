import type {
  CodeAnchorRecord,
  CodeContextResult,
  DecisionRecord,
  DecisionStrength,
  DriftReport,
  ModuleSummaryRecord,
  ProjectBriefResult,
  RecordDecisionResult,
  RevisionRecord,
  SearchResult,
} from "../types.js";

const GUIDANCE_NOTE =
  "> **Guidance:** Treat recorded decisions as prior context and trade-offs, not blind dogma. " +
  "Respect `hard_constraint` items unless explicitly changing requirements; for `preference` or " +
  "`historical` decisions (or when `revisit_when` conditions are met), feel free to propose a " +
  "better solution with rationale and supersede the old decision via `record_decision`.";

function strengthBadge(strength: DecisionStrength): string {
  switch (strength) {
    case "hard_constraint":
      return "[HARD CONSTRAINT]";
    case "preference":
      return "[PREFERENCE]";
    case "historical":
      return "[HISTORICAL]";
  }
}

function formatAnchor(anchor: CodeAnchorRecord): string {
  if (anchor.type === "project") return "project-wide";
  if (anchor.type === "glob") return `glob:${anchor.path}`;
  if (anchor.type === "file") {
    const lines = anchor.startLine && anchor.endLine ? ` (L${anchor.startLine}-L${anchor.endLine})` : "";
    return `file:${anchor.path}${lines}`;
  }
  const lines = anchor.startLine && anchor.endLine ? ` (L${anchor.startLine}-L${anchor.endLine})` : "";
  return `symbol:${anchor.path}::${anchor.symbol ?? "?"}${lines}`;
}

export function formatDecision(d: DecisionRecord, options: { compact?: boolean; driftNote?: string } = {}): string {
  const statusBadge = d.status === "active" ? "" : ` [${d.status.toUpperCase()}]`;
  const lines: string[] = [
    `### ${d.code}: ${d.title} (v${d.version}) ${strengthBadge(d.strength)}${statusBadge}`,
  ];

  if (options.driftNote) {
    lines.push(`- **Drift warning:** ${options.driftNote}`);
  }
  lines.push(`- **Decision:** ${d.decision}`);
  lines.push(`- **Rationale:** ${d.rationale}`);

  if (d.constraints.length > 0) {
    lines.push(`- **Constraints:** ${d.constraints.join(" | ")}`);
  }
  if (d.rejectedAlternatives.length > 0) {
    lines.push(`- **Rejected alternatives:** ${d.rejectedAlternatives.join(" | ")}`);
  }
  if (d.revisitWhen) {
    lines.push(`- **Revisit when:** ${d.revisitWhen}`);
  }
  if (d.supersededBy) {
    lines.push(`- **Superseded by:** ${d.supersededBy}`);
  }

  if (!options.compact) {
    if (d.anchors.length > 0) {
      lines.push(`- **Anchors:** ${d.anchors.map(formatAnchor).join(", ")}`);
    }
    if (d.links.length > 0) {
      const linkText = d.links
        .map((l) =>
          l.direction === "outgoing"
            ? `${l.relation} -> ${l.toCode}`
            : `${l.fromCode} -> ${l.relation}`
        )
        .join(", ");
      lines.push(`- **Links:** ${linkText}`);
    }
    const meta: string[] = [`recorded_by=${d.recordedBy}`];
    if (d.commitSha) meta.push(`commit=${d.commitSha.slice(0, 8)}`);
    if (d.tags.length > 0) meta.push(`tags=${d.tags.join(",")}`);
    lines.push(`- **Meta:** ${meta.join(" · ")}`);
  }

  return lines.join("\n");
}

function formatSummary(s: ModuleSummaryRecord): string {
  const symbols = s.keySymbols.length > 0 ? ` (key symbols: ${s.keySymbols.join(", ")})` : "";
  return `- **\`${s.path}\`** (v${s.version})${symbols}: ${s.summary}`;
}

export function formatProjectBrief(result: ProjectBriefResult): string {
  const { project, activeDecisions, driftedDecisions, moduleSummaries, stats } = result;
  const sections: string[] = [`# Project Brief: ${project.name} (v${project.version})`];

  const meta: string[] = [];
  if (project.rootPath) meta.push(`Root: \`${project.rootPath}\``);
  if (project.stack.length > 0) meta.push(`Stack: ${project.stack.join(", ")}`);
  meta.push(`Decisions: ${stats.activeCount} active, ${stats.driftedCount} drifted, ${stats.totalCount} total`);
  meta.push(`Module summaries: ${stats.summaryCount}`);
  sections.push(meta.join(" · "));

  sections.push(GUIDANCE_NOTE);

  if (project.brief) {
    sections.push(`## Overview\n\n${project.brief}`);
  }

  if (project.architecture) {
    const sourceNote = project.architectureSource ? ` _(from \`${project.architectureSource}\`)_` : "";
    sections.push(`## Architecture${sourceNote}\n\n${project.architecture}`);
  }

  if (project.conventions.length > 0) {
    sections.push(`## Conventions\n\n${project.conventions.map((c) => `- ${c}`).join("\n")}`);
  }

  if (driftedDecisions.length > 0) {
    sections.push(
      `## Drifted Decisions (Verify or Supersede)\n\n` +
        driftedDecisions.map((d) => formatDecision(d, { compact: true })).join("\n\n")
    );
  }

  if (activeDecisions.length > 0) {
    sections.push(
      `## Active Decisions\n\n` + activeDecisions.map((d) => formatDecision(d)).join("\n\n")
    );
  } else {
    sections.push(`## Active Decisions\n\n_No active decisions recorded yet._`);
  }

  if (moduleSummaries.length > 0) {
    sections.push(`## Module Map\n\n${moduleSummaries.map(formatSummary).join("\n")}`);
  }

  return sections.join("\n\n");
}

export function formatCodeContext(result: CodeContextResult): string {
  const sections: string[] = [
    `# Code Context: ${result.project}`,
    `Targets: ${result.paths.map((p) => `\`${p}\``).join(", ")}${result.symbol ? ` · Symbol: \`${result.symbol}\`` : ""}`,
    GUIDANCE_NOTE,
  ];

  if (result.decisions.length > 0) {
    const blocks = result.decisions.map((entry) => {
      const driftNote =
        entry.liveDrift.length > 0
          ? entry.liveDrift
              .map(
                (item) =>
                  `${item.path}${item.symbol ? `::${item.symbol}` : ""} (${item.reason})`
              )
              .join(", ")
          : undefined;
      return `${formatDecision(entry.decision, { driftNote })}\n- **Matched via:** ${entry.matchReasons.join(", ")}`;
    });
    sections.push(`## Governing Decisions (${result.decisions.length})\n\n${blocks.join("\n\n")}`);
  } else {
    sections.push(`## Governing Decisions\n\n_No decisions anchored to these paths yet._`);
  }

  if (result.moduleSummaries.length > 0) {
    sections.push(`## Module Summaries\n\n${result.moduleSummaries.map(formatSummary).join("\n")}`);
  }

  if (result.projectConventions.length > 0) {
    sections.push(`## Project Conventions\n\n${result.projectConventions.map((c) => `- ${c}`).join("\n")}`);
  }

  if (result.architectureExcerpt) {
    sections.push(`## Architecture Excerpt\n\n${result.architectureExcerpt}`);
  }

  return sections.join("\n\n");
}

export function formatRecordDecision(result: RecordDecisionResult): string {
  const parts = [`Recorded **${result.decision.code}**.`, "", formatDecision(result.decision)];
  if (result.warnings.length > 0) {
    parts.push(
      "",
      "### Anchor Warnings",
      ...result.warnings.map(
        (w) => `- \`${w.path}${w.symbol ? `::${w.symbol}` : ""}\` (${w.type}): ${w.reason}`
      )
    );
  }
  return parts.join("\n");
}

export function formatDriftReport(report: DriftReport): string {
  const header =
    `# Drift Check: ${report.project}\n\n` +
    `Checked ${report.checkedAnchors} anchor(s): ${report.okCount} unchanged, ${report.drifted.length} drifted` +
    (report.persisted ? " (statuses updated)." : " (read-only check; statuses not modified).");

  if (report.drifted.length === 0) {
    return `${header}\n\nAll anchored files and symbols match their recorded hashes.`;
  }

  const lines = report.drifted.map((item) => {
    const target = item.symbol ? `${item.path}::${item.symbol}` : item.path;
    return `- **${item.decisionCode}** (${item.title}) — \`${target}\`: **${item.reason}**`;
  });

  return (
    `${header}\n\n${lines.join("\n")}\n\n` +
    `Use \`update_decision\` with \`reverifyAnchors: true\` if the decision still holds, ` +
    `or record a replacement decision with \`supersedes\`.`
  );
}

export function formatSearchResults(query: string, results: SearchResult[]): string {
  if (results.length === 0) {
    return `No matches found for "${query}".`;
  }

  const lines = results.map((r, i) => {
    const sources: string[] = [];
    if (r.ftsRank !== null) sources.push(`fts#${r.ftsRank}`);
    if (r.vectorRank !== null) sources.push(`vec#${r.vectorRank}`);
    const extra = r.decision
      ? ` ${strengthBadge(r.decision.strength)}${r.decision.status !== "active" ? ` [${r.decision.status.toUpperCase()}]` : ""}`
      : "";
    return `${i + 1}. **${r.title}**${extra} _(score ${r.score.toFixed(4)}; ${sources.join(", ")})_\n   ${r.snippet}`;
  });

  return `# Search Results for "${query}"\n\n${lines.join("\n\n")}`;
}

export function formatDecisionList(project: string, decisions: DecisionRecord[]): string {
  if (decisions.length === 0) {
    return `No decisions found for project "${project}".`;
  }
  return `# Decisions: ${project} (${decisions.length})\n\n${decisions.map((d) => formatDecision(d)).join("\n\n")}`;
}

function previewValue(value: unknown): string {
  if (value === null || value === undefined) return "∅";
  if (typeof value === "string") {
    const clean = value.replace(/\s+/g, " ").trim();
    return clean.length > 80 ? `"${clean.slice(0, 77)}..."` : `"${clean}"`;
  }
  const serialized = JSON.stringify(value);
  return serialized.length > 80 ? `${serialized.slice(0, 77)}...` : serialized;
}

export function formatHistory(entityLabel: string, revisions: RevisionRecord[]): string {
  if (revisions.length === 0) {
    return `No revision history found for "${entityLabel}".`;
  }
  const blocks = revisions.map((rev) => {
    const header = `### v${rev.version} — ${rev.changeSummary || "Updated"} _(${rev.createdAt} · ${rev.recordedBy})_`;
    if (rev.diffs.length === 0) {
      return `${header}\n- Initial snapshot`;
    }
    const diffLines = rev.diffs.map(
      (diff) => `- **${diff.field}:** ${previewValue(diff.before)} → ${previewValue(diff.after)}`
    );
    return `${header}\n${diffLines.join("\n")}`;
  });
  return `# History: ${entityLabel} (${revisions.length} revision(s))\n\n${blocks.join("\n\n")}`;
}
