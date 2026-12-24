#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { formatDecisionList, formatDriftReport, formatHistory, formatProjectBrief } from "../mcp/format.js";
import { startHttpServer } from "../server.js";
import { MemoriaStore } from "../services/store.js";
import type { DecisionStatus, RevisionEntityType } from "../types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getFlag(args: string[], names: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (names.includes(args[i]) && i + 1 < args.length) {
      return args[i + 1];
    }
  }
  return undefined;
}

function hasFlag(args: string[], names: string[]): boolean {
  return args.some((a) => names.includes(a));
}

function positionalArgs(args: string[]): string[] {
  const result: string[] = [];
  const valueFlags = new Set(["--path", "-p", "--status", "-s", "--out", "-o", "--in", "-i"]);
  for (let i = 0; i < args.length; i++) {
    if (valueFlags.has(args[i])) {
      i++;
      continue;
    }
    if (args[i].startsWith("-")) continue;
    result.push(args[i]);
  }
  return result;
}

function printHelp(): void {
  console.log(`
Memoria — Local-first decision & context memory for AI coding agents

Usage:
  memoria <command> [arguments] [options]

Commands:
  init [project] [--path <dir>]      Register a local repo (read-only) and draft its brief
  brief <project>                    Print project brief, architecture, and active decisions
  list <project> [--status <status>] List decisions (active | superseded | drifted | deprecated)
  drift <project> [--no-persist]     Check anchored code hashes (exits 2 if drift detected)
  history <project> <type> [ref]     Show revision history (type: brief | decision | summary)
  export <project> [--out <file>]    Export project memory outside the repository
  import <project> [--in <file>]     Import an external JSON snapshot into the central DB
  rules                              Print ready-to-paste agent instructions (docs/AGENT_RULES.md)
  serve                              Start the local Web UI, Streamable HTTP MCP, and REST server
  help                               Show this help message

Environment:
  MEMORIA_DB_PATH      SQLite DB path (default: ~/.memoria/memoria.db)
  MEMORIA_EXPORT_DIR   External export root (default: ~/.memoria/exports)
  MEMORIA_HOST         HTTP bind host (default: 127.0.0.1)
  MEMORIA_PORT         HTTP bind port (default: 8185)
  MEMORIA_API_KEY      Optional Bearer token for HTTP endpoints
  MEMORIA_READ_ONLY    Set to "true" to freeze DB for cross-model comparisons
  MEMORIA_OLLAMA_URL   Optional local Ollama URL for hybrid semantic search
  MEMORIA_EMBED_MODEL  Ollama embedding model (default: nomic-embed-text)
`);
}

function createStore(): MemoriaStore {
  return new MemoriaStore({
    dbPath: config.dbPath,
    exportDir: config.exportDir,
    readOnly: config.readOnly,
    ollamaUrl: config.ollamaUrl,
    embedModel: config.embedModel,
  });
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);

  if (!command || command === "help" || command === "--help" || command === "-h") {
    printHelp();
    return;
  }

  if (command === "rules") {
    const rulesPath = path.resolve(__dirname, "../../docs/AGENT_RULES.md");
    process.stdout.write(fs.readFileSync(rulesPath, "utf-8"));
    return;
  }

  if (command === "serve") {
    await startHttpServer(config);
    return;
  }

  const pos = positionalArgs(rest);
  const store = createStore();
  try {
    switch (command) {
      case "init": {
        const rootPath = path.resolve(getFlag(rest, ["--path", "-p"]) ?? process.cwd());
        const name = pos[0] ?? path.basename(rootPath);
        const project = store.initProject({ name, rootPath });
        console.log(`Initialized "${project.name}" from ${project.rootPath}`);
        if (project.architectureSource) {
          console.log(`Architecture loaded from: ${project.architectureSource}`);
        }
        if (project.stack.length > 0) {
          console.log(`Detected stack: ${project.stack.join(", ")}`);
        }
        break;
      }
      case "brief": {
        const project = pos[0];
        if (!project) throw new Error("Usage: memoria brief <project>");
        console.log(formatProjectBrief(store.getProjectBrief(project)));
        break;
      }
      case "list": {
        const project = pos[0];
        if (!project) throw new Error("Usage: memoria list <project> [--status <status>]");
        const status = getFlag(rest, ["--status", "-s"]) as DecisionStatus | undefined;
        console.log(formatDecisionList(project, store.listDecisions(project, { status })));
        break;
      }
      case "drift": {
        const project = pos[0];
        if (!project) throw new Error("Usage: memoria drift <project> [--no-persist]");
        const persist = !hasFlag(rest, ["--no-persist"]);
        const report = store.checkDrift(project, { persist });
        console.log(formatDriftReport(report));
        if (report.drifted.length > 0) {
          process.exitCode = 2;
        }
        break;
      }
      case "history": {
        const project = pos[0];
        const rawType = pos[1];
        const entityRef = pos[2];
        if (!project || !rawType) {
          throw new Error("Usage: memoria history <project> <brief|decision|summary> [ref]");
        }
        const typeMap: Record<string, RevisionEntityType> = {
          brief: "project_brief",
          project_brief: "project_brief",
          decision: "decision",
          summary: "summary",
        };
        const entityType = typeMap[rawType.toLowerCase()];
        if (!entityType) {
          throw new Error(`Invalid history type "${rawType}". Use brief, decision, or summary.`);
        }
        const revisions = store.getHistory(project, entityType, entityRef);
        console.log(formatHistory(entityRef ?? project, revisions));
        break;
      }
      case "export": {
        const project = pos[0];
        if (!project) throw new Error("Usage: memoria export <project> [--out <file>]");
        const out = getFlag(rest, ["--out", "-o"]);
        const res = store.exportProject(project, out);
        console.log(
          `Exported "${project}" (${res.decisionCount} decision(s), ${res.summaryCount} summary/summaries) to ${res.path}`
        );
        break;
      }
      case "import": {
        const project = pos[0];
        if (!project) throw new Error("Usage: memoria import <project> [--in <file>]");
        const input = getFlag(rest, ["--in", "-i"]);
        const res = store.importProject(project, input);
        console.log(
          `Imported "${project}" (${res.decisionCount} decision(s), ${res.summaryCount} summary/summaries) from ${res.path}`
        );
        break;
      }
      default:
        console.error(`Unknown command: ${command}`);
        printHelp();
        process.exitCode = 1;
    }
  } finally {
    store.close();
  }
}

main().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
