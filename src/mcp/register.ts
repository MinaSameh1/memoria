import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MemoriaStore } from "../services/store.js";
import {
  formatCodeContext,
  formatDecision,
  formatDecisionList,
  formatDriftReport,
  formatHistory,
  formatProjectBrief,
  formatRecordDecision,
  formatSearchResults,
} from "./format.js";

const anchorSchema = z.object({
  type: z.enum(["project", "glob", "file", "symbol"]),
  path: z.string().optional().describe("Project-relative path or glob (required for glob, file, symbol)"),
  symbol: z.string().optional().describe("Function, class, type, or method name (required for symbol)"),
});

const linkSchema = z.object({
  targetCode: z.string().describe("Existing decision code, e.g. DEC-001"),
  relation: z.enum(["SUPERSEDES", "DEPENDS_ON", "CONFLICTS_WITH", "REFINES"]),
});

function ok(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
}

export function registerMemoriaMcp(server: McpServer, store: MemoriaStore): void {
  server.registerResource(
    "project-brief",
    new ResourceTemplate("memoria://projects/{project}/brief", {
      list: async () => ({
        resources: store.listProjects().map((p) => ({
          uri: `memoria://projects/${encodeURIComponent(p.name)}/brief`,
          name: `${p.name} brief`,
          description: `Project brief, architecture, active decisions, and module map for ${p.name}`,
          mimeType: "text/markdown",
        })),
      }),
    }),
    {
      title: "Project Brief",
      description: "Project overview, architecture, conventions, active decisions, and drift alerts.",
      mimeType: "text/markdown",
    },
    async (uri, variables) => {
      const rawProject = Array.isArray(variables.project) ? variables.project[0] : variables.project;
      const project = decodeURIComponent(String(rawProject ?? ""));
      const brief = store.getProjectBrief(project);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text: formatProjectBrief(brief),
          },
        ],
      };
    }
  );

  server.registerTool(
    "init_project",
    {
      title: "Initialize Project",
      description:
        "Register a local project repository (read-only) and auto-draft its brief, stack, and architecture doc without ingesting full source code.",
      inputSchema: {
        name: z.string().min(1).describe("Project identifier"),
        rootPath: z.string().min(1).describe("Absolute path to the local project repository (never modified)"),
        brief: z.string().optional().describe("Optional project overview override"),
        architecture: z.string().optional().describe("Optional architecture summary override"),
        conventions: z.array(z.string()).optional().describe("Optional project conventions"),
        stack: z.array(z.string()).optional().describe("Optional technology stack override"),
      },
    },
    async (args) => {
      try {
        const project = store.initProject(args);
        const brief = store.getProjectBrief(project.name);
        return ok(`Initialized project **${project.name}**.\n\n${formatProjectBrief(brief)}`);
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "update_project_brief",
    {
      title: "Update Project Brief",
      description:
        "Update a project's overview, architecture summary, conventions, stack, or rootPath.",
      inputSchema: {
        project: z.string().min(1),
        rootPath: z.string().optional(),
        brief: z.string().optional(),
        architecture: z.string().optional(),
        conventions: z.array(z.string()).optional(),
        stack: z.array(z.string()).optional(),
        rescanArchitecture: z.boolean().optional().describe("Re-read ARCHITECTURE.md / DESIGN.md from rootPath"),
        changeSummary: z.string().optional().describe("Short reason for this revision"),
        recordedBy: z.string().optional().describe("Author or model name"),
      },
    },
    async (args) => {
      try {
        const project = store.updateProjectBrief(args);
        return ok(
          `Updated brief for **${project.name}**.` +
            (project.architectureSource ? ` Architecture source: \`${project.architectureSource}\`.` : "")
        );
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "get_project_brief",
    {
      title: "Get Project Brief",
      description:
        "Session-start tool: returns the project overview, architecture, conventions, active decisions, module map, and any drifted decision alerts.",
      inputSchema: {
        project: z.string().min(1).describe("Project identifier"),
      },
    },
    async (args) => {
      try {
        return ok(formatProjectBrief(store.getProjectBrief(args.project)));
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "get_code_context",
    {
      title: "Get Code Context",
      description:
        "Pre-edit lookup: given project-relative file path(s) and an optional symbol, returns governing decisions, constraints, rejected alternatives, module summaries, architecture excerpt, and live drift warnings.",
      inputSchema: {
        project: z.string().min(1).describe("Project identifier"),
        paths: z.array(z.string().min(1)).min(1).describe("Project-relative file path(s)"),
        symbol: z.string().optional().describe("Optional symbol name being inspected or edited"),
        includeProjectWide: z.boolean().optional().describe("Include project-wide decisions (default true)"),
      },
    },
    async (args) => {
      try {
        const result = store.getCodeContext(args.project, args.paths, {
          symbol: args.symbol,
          includeProjectWide: args.includeProjectWide,
        });
        return ok(formatCodeContext(result));
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "record_decision",
    {
      title: "Record Decision",
      description:
        "Record a non-obvious architectural decision, invariant, or trade-off anchored to project, glob, file, or symbol targets. Automatically hashes anchored code for drift detection.",
      inputSchema: {
        project: z.string().min(1),
        title: z.string().min(1).describe("Short decision title"),
        decision: z.string().min(1).describe("What was chosen"),
        rationale: z.string().min(1).describe("Why this choice was made"),
        rejectedAlternatives: z.array(z.string()).optional().describe("Options considered and rejected"),
        constraints: z.array(z.string()).optional().describe("Concrete invariants or rules to watch"),
        strength: z
          .enum(["hard_constraint", "preference", "historical"])
          .optional()
          .describe("How strongly to hold this decision: hard_constraint, preference (default), or historical"),
        revisitWhen: z.string().optional().describe("Conditions under which this decision should be reconsidered"),
        tags: z.array(z.string()).optional(),
        anchors: z.array(anchorSchema).optional().describe("Code targets (defaults to project-wide)"),
        supersedes: z.string().optional().describe("Existing decision code (e.g. DEC-001) replaced by this decision"),
        links: z.array(linkSchema).optional().describe("Additional typed links to existing decisions"),
        recordedBy: z.string().optional().describe("Author or model name (e.g. claude, codex, local-qwen, user)"),
      },
    },
    async (args) => {
      try {
        const result = await store.recordDecision(args);
        return ok(formatRecordDecision(result));
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "update_decision",
    {
      title: "Update Decision",
      description:
        "Edit a decision's fields, anchors, status, strength, or revisit conditions, append a note, or re-verify drifted anchor hashes against current code. Every update records a new version.",
      inputSchema: {
        project: z.string().min(1),
        code: z.string().min(1).describe("Decision code, e.g. DEC-001"),
        title: z.string().optional(),
        decision: z.string().optional(),
        rationale: z.string().optional(),
        rejectedAlternatives: z.array(z.string()).optional(),
        constraints: z.array(z.string()).optional(),
        tags: z.array(z.string()).optional(),
        anchors: z.array(anchorSchema).optional().describe("Replacement code anchors (re-hashed from disk)"),
        status: z.enum(["active", "superseded", "drifted", "deprecated"]).optional(),
        strength: z.enum(["hard_constraint", "preference", "historical"]).optional(),
        revisitWhen: z.string().optional(),
        note: z.string().optional().describe("Note to append to rationale"),
        reverifyAnchors: z.boolean().optional().describe("Refresh stored file/symbol hashes from disk"),
        changeSummary: z.string().optional().describe("Short reason for this revision"),
        recordedBy: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const { decision, warnings } = await store.updateDecision(args);
        let text = `Updated **${decision.code}**.\n\n${formatDecision(decision)}`;
        if (warnings.length > 0) {
          text +=
            "\n\n### Anchor Warnings\n" +
            warnings
              .map((w) => `- \`${w.path}${w.symbol ? `::${w.symbol}` : ""}\`: ${w.reason}`)
              .join("\n");
        }
        return ok(text);
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "search_memory",
    {
      title: "Search Memory",
      description:
        "Search decisions, rationales, rejected alternatives, constraints, and module summaries using FTS5 full-text search (and optional local Ollama embeddings via RRF).",
      inputSchema: {
        project: z.string().min(1),
        query: z.string().min(1),
        includeInactive: z.boolean().optional().describe("Include superseded/deprecated decisions (default false)"),
        limit: z.number().int().min(1).max(50).optional().describe("Max results (default 10)"),
      },
    },
    async (args) => {
      try {
        const results = await store.searchMemory(args.project, args.query, {
          includeInactive: args.includeInactive,
          limit: args.limit,
        });
        return ok(formatSearchResults(args.query, results));
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "check_drift",
    {
      title: "Check Drift",
      description:
        "Compare stored file/symbol hashes for active decisions against the current repository on disk and flag changed or missing targets.",
      inputSchema: {
        project: z.string().min(1),
        persist: z.boolean().optional().describe("Update drifted decision statuses in DB (default true when writable)"),
      },
    },
    async (args) => {
      try {
        const report = store.checkDrift(args.project, { persist: args.persist });
        return ok(formatDriftReport(report));
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "save_module_summary",
    {
      title: "Save Module Summary",
      description:
        "Save a concise summary and key symbols for a folder or file so future sessions understand the module without re-reading everything.",
      inputSchema: {
        project: z.string().min(1),
        path: z.string().min(1).describe("Project-relative directory or file path (or '.' for root)"),
        summary: z.string().min(1).describe("Concise 2-6 sentence summary of what this module owns"),
        keySymbols: z.array(z.string()).optional(),
        changeSummary: z.string().optional().describe("Short reason for this revision"),
        recordedBy: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const saved = await store.saveModuleSummary(args);
        return ok(`Saved module summary for \`${saved.path}\` in **${saved.project}**.`);
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "list_decisions",
    {
      title: "List Decisions",
      description: "List decisions for a project with optional status, strength, or path prefix filters.",
      inputSchema: {
        project: z.string().min(1),
        status: z.enum(["active", "superseded", "drifted", "deprecated"]).optional(),
        strength: z.enum(["hard_constraint", "preference", "historical"]).optional(),
        pathPrefix: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args) => {
      try {
        const decisions = store.listDecisions(args.project, {
          status: args.status,
          strength: args.strength,
          pathPrefix: args.pathPrefix,
          limit: args.limit,
        });
        return ok(formatDecisionList(args.project, decisions));
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "sync_project_export",
    {
      title: "Sync Project Export",
      description:
        "Export or import a project's Memoria snapshot as JSON outside the target repository (defaults to ~/.memoria/exports/<project>/decisions.json).",
      inputSchema: {
        project: z.string().min(1),
        mode: z.enum(["export", "import"]),
        exportPath: z
          .string()
          .optional()
          .describe("Optional external JSON path (must be outside the project's rootPath)"),
      },
    },
    async (args) => {
      try {
        if (args.mode === "export") {
          const res = store.exportProject(args.project, args.exportPath);
          return ok(
            `Exported **${args.project}** (${res.decisionCount} decision(s), ${res.summaryCount} module summary/summaries) to \`${res.path}\`.`
          );
        }
        const res = store.importProject(args.project, args.exportPath);
        return ok(
          `Imported **${args.project}** (${res.decisionCount} decision(s), ${res.summaryCount} module summary/summaries) from \`${res.path}\`.`
        );
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "get_history",
    {
      title: "Get Version History",
      description:
        "Inspect append-only revision history and field-level diffs for a project brief, decision, or module summary.",
      inputSchema: {
        project: z.string().min(1),
        entityType: z.enum(["project_brief", "decision", "summary"]),
        entityRef: z
          .string()
          .optional()
          .describe("Decision code (e.g. DEC-001) or module path; omit for project_brief"),
      },
    },
    async (args) => {
      try {
        const revisions = store.getHistory(args.project, args.entityType, args.entityRef);
        const label = args.entityRef ?? args.project;
        return ok(formatHistory(label, revisions));
      } catch (err) {
        return fail(err);
      }
    }
  );

  server.registerTool(
    "restore_version",
    {
      title: "Restore Version",
      description:
        "Non-destructively restore a project brief, decision, or module summary to a previous version (creates a new version without deleting history).",
      inputSchema: {
        project: z.string().min(1),
        entityType: z.enum(["project_brief", "decision", "summary"]),
        targetVersion: z.number().int().min(1),
        entityRef: z
          .string()
          .optional()
          .describe("Decision code (e.g. DEC-001) or module path; omit for project_brief"),
        recordedBy: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const restored = await store.restoreVersion(
          args.project,
          args.entityType,
          args.entityRef,
          args.targetVersion,
          args.recordedBy ?? "user"
        );
        const newVersion = (restored as { version?: number }).version ?? "?";
        return ok(
          `Restored ${args.entityType} **${args.entityRef ?? args.project}** from v${args.targetVersion} as **v${newVersion}**.`
        );
      } catch (err) {
        return fail(err);
      }
    }
  );
}
