# Memoria

> **A local-first decision & context memory MCP server for AI coding agents — with version history, symbol-level drift detection, and a built-in Web UI.**

[![Node.js >= 22.5](https://img.shields.io/badge/node-%3E%3D22.5-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![MCP Compatible](https://img.shields.io/badge/MCP-stdio%20%7C%20Streamable%20HTTP-0f766e)](https://modelcontextprotocol.io/)

Modern coding agents can already read *what* your code does. What they lose between sessions—and when you switch between **Antigravity, Codex, Claude Code, OpenCode, Hermes, Cursor, or local models**—is ***why*** it was built that way.

Instead of chunking and embedding 1,000,000 lines of source code, **Memoria** keeps one fast, local SQLite database of:

- **Project Briefs & Architecture** — deterministic scan of `README.md`, `ARCHITECTURE.md` / `DESIGN.md`, and manifests (zero LLM calls, zero repo edits)
- **Versioned Decisions (`DEC-001`, `DEC-002`, ...)** — rationale, rejected alternatives, constraints, `strength`, and `revisitWhen` conditions anchored to symbols, files, globs, or the project
- **On-Demand Module Summaries** — concise 2–6 sentence notes saved as agents explore subsystems
- **Symbol-Level Drift Detection** — hashes anchored functions/classes/files so stale decisions are flagged when code changes (while editing unrelated lines in the same file won't trigger false alarms)
- **Append-Only History & Non-Destructive Restore** — every edit to a brief, decision, or module summary records a new version with field-level diffs
- **Built-In Local Web UI** — view, edit, diff, restore, check drift, delete projects safely, and preview the exact context models receive at `http://127.0.0.1:8185`

```
┌────────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌───────────────┐
│Antigravity │  │  Codex   │  │ OpenCode │  │  Hermes  │  │  Web UI / API │
└─────┬──────┘  └────┬─────┘  └────┬─────┘  └────┬─────┘  └───────┬───────┘
      │ stdio MCP    │ stdio MCP   │ stdio MCP   │ stdio MCP      │ HTTP :8185
      └──────────────┴─────────────┴─────────────┴────────────────┘
                                   │
                        ┌──────────▼──────────┐
                        │   Memoria (Node.js) │
                        │  node:sqlite + FTS5 │  (WAL mode, zero Docker)
                        └─────┬──────────┬────┘
                              │          │
             read-only hashes │          │ external JSON snapshots
                              ▼          ▼
                     Your Code Repos   ~/.memoria/exports/<project>/decisions.json
                     (never modified)
```

---

## Why Memoria?

- **Zero Docker, zero native addons** — runs directly on Node.js `>=22.5.0` using built-in `node:sqlite` + FTS5 (`bm25()`). Starts in ~250ms. Optional local Ollama embeddings (`MEMORIA_OLLAMA_URL`) blend in via Reciprocal Rank Fusion and silently fall back to FTS5 if Ollama is offline.
- **Target repositories stay 100% untouched** — Memoria never writes dotfiles or metadata into your project repos. Exports default to `~/.memoria/exports/<project>/decisions.json` and explicitly reject paths inside a project's `rootPath`.
- **Decisions are context, not dogma** — every decision has a `strength` (`hard_constraint`, `preference`, or `historical`) and optional `revisitWhen` trigger. Tool outputs remind models to surface trade-offs and propose superseding outdated choices whenever a better solution or changed assumption arises.
- **Built for cross-model comparison** — give Antigravity, Codex, Claude, OpenCode, Hermes, and local models the exact same context snapshot. Enable `MEMORIA_READ_ONLY=true` to freeze the database while benchmarking models side by side, and inspect `recordedBy` provenance to see which model wrote what.
- **Safe by default** — project deletion is intentionally **UI/REST-only** (never exposed as an MCP tool) so no AI agent can wipe a project's history.

---

## Requirements

- **Node.js `>=22.5.0`** (for built-in `node:sqlite`)
- **pnpm** (`npm i -g pnpm` or Corepack)
- _(Optional)_ **Ollama** running locally if you want hybrid semantic + FTS5 search

---

## Installation & Quickstart

### 1. Clone, install, and build

```bash
git clone https://github.com/<your-username>/Memoria.git
cd Memoria
pnpm run install:all
pnpm run build
```

_(Optional)_ Link the `memoria` CLI globally so you can run `memoria` from any directory:

```bash
pnpm link --global
```

### 2. Register a project (read-only)

```bash
node dist/cli/index.js init my-app --path /path/to/my-app
node dist/cli/index.js brief my-app
```

Memoria scans top-level folders, detects the stack (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `Dockerfile`, etc.), drafts an overview from `README.md`, and loads `ARCHITECTURE.md` or `DESIGN.md` (at repo root or under `docs/`) if present—**without writing anything into `/path/to/my-app`**.

### 3. Launch the local Web UI & HTTP server

```bash
node dist/cli/index.js serve
```

Open **[http://127.0.0.1:8185](http://127.0.0.1:8185)** in your browser to:
- View & edit the **Brief & Architecture** (plus one-click **Rescan Architecture**)
- Create, filter, edit, supersede, and re-verify **Decisions** (including interactive code anchors)
- Maintain **Module Summaries**
- Open **History** on any brief, decision, or module summary to inspect field-level diffs and **Restore** any prior version non-destructively
- Use **Context Playground** to preview the exact `get_code_context` and `search_memory` results AI models receive
- Export/import snapshots outside the repo, check drift, or safely delete projects (UI-only)

Because SQLite runs in WAL mode, the Web UI and all stdio MCP agents can run concurrently against `~/.memoria/memoria.db`.

---

## Connecting AI Agents (MCP)

All agents below connect to the same local stdio MCP server and share `~/.memoria/memoria.db`. Replace `/absolute/path/to/Memoria` with your clone path (and check `which node` if your client doesn't inherit your shell `$PATH`).

See **[docs/SETUP.md](docs/SETUP.md)** for full step-by-step instructions, Streamable HTTP setup, and troubleshooting.

<details>
<summary><strong>Antigravity</strong> (<code>~/.gemini/config/mcp_config.json</code>)</summary>

```json
{
  "mcpServers": {
    "memoria": {
      "command": "node",
      "args": ["/absolute/path/to/Memoria/dist/index.js"],
      "env": {
        "MEMORIA_DB_PATH": "/home/you/.memoria/memoria.db",
        "MEMORIA_EXPORT_DIR": "/home/you/.memoria/exports"
      }
    }
  }
}
```
</details>

<details>
<summary><strong>Codex</strong> (<code>~/.codex/config.toml</code>)</summary>

```toml
[mcp_servers.memoria]
command = "node"
args = ["/absolute/path/to/Memoria/dist/index.js"]

[mcp_servers.memoria.env]
MEMORIA_DB_PATH = "/home/you/.memoria/memoria.db"
MEMORIA_EXPORT_DIR = "/home/you/.memoria/exports"
```
</details>

<details>
<summary><strong>Claude Code</strong> (CLI or <code>.mcp.json</code>)</summary>

```bash
claude mcp add memoria -- node /absolute/path/to/Memoria/dist/index.js
```
</details>

<details>
<summary><strong>OpenCode</strong> (<code>~/.config/opencode/opencode.json</code>)</summary>

```json
{
  "mcp": {
    "memoria": {
      "type": "local",
      "command": ["node", "/absolute/path/to/Memoria/dist/index.js"],
      "enabled": true
    }
  }
}
```
</details>

<details>
<summary><strong>Hermes</strong> (<code>~/.hermes/config.yaml</code>)</summary>

```yaml
mcp_servers:
  memoria:
    command: node
    args:
      - /absolute/path/to/Memoria/dist/index.js
    env:
      MEMORIA_DB_PATH: /home/you/.memoria/memoria.db
      MEMORIA_EXPORT_DIR: /home/you/.memoria/exports
    enabled: true
```
</details>

<details>
<summary><strong>Streamable HTTP</strong> (any remote/shared local MCP client)</summary>

Run `node dist/cli/index.js serve` and point your MCP client at:
```
http://127.0.0.1:8185/mcp
```
Optionally set `MEMORIA_API_KEY` to require `Authorization: Bearer <key>`.
</details>

### Add Agent Workflow Rules

Give your agents a short rule snippet so they automatically check the brief at launch, look up code context before editing, and record non-obvious decisions without treating preferences as blind dogma:

```bash
node dist/cli/index.js rules
```

Copy the output (or [docs/AGENT_RULES.md](docs/AGENT_RULES.md)) into your `AGENTS.md`, `CLAUDE.md`, or global editor rules.

---

## Comparing Models on Identical Context

1. Register a project and populate its brief, architecture, and baseline decisions once.
2. Save a clean external backup:
   ```bash
   node dist/cli/index.js export my-app
   ```
3. Run each model/agent with **`MEMORIA_READ_ONLY=true`** in its Memoria MCP `env` block. Every model receives the exact same deterministically ordered brief, decisions, and search results, while writes are blocked so earlier runs never contaminate later ones.
4. To compare *proposals* from different models, point each run at a copy of `~/.memoria/memoria.db` (or re-import from `~/.memoria/exports/my-app/decisions.json`) and tag writes with `recordedBy` (`claude`, `codex`, `qwen-local`, etc.). Filter by author/model in the Web UI's **Decisions** tab.

---

## MCP Tools & Resources (13 Tools + 1 Resource)

| Tool | Purpose |
| --- | --- |
| `init_project` | Register a repo (read-only) and auto-draft its brief, stack, and architecture |
| `update_project_brief` | Edit overview, architecture, conventions, stack, or rescan `ARCHITECTURE.md` |
| `get_project_brief` | Session-start packet: overview, architecture, conventions, active & drifted decisions, module map |
| `get_code_context` | Pre-edit lookup for file path(s) + optional symbol, including live drift checks |
| `record_decision` | Create `DEC-xxx` with rationale, rejected alternatives, constraints, `strength`, `revisitWhen`, links, and hashed anchors |
| `update_decision` | Edit fields/anchors/status/strength, append a rationale note, or re-verify anchor hashes (`reverifyAnchors: true`) |
| `search_memory` | FTS5 `bm25()` + optional Ollama cosine similarity via Reciprocal Rank Fusion |
| `check_drift` | Scan active file/symbol anchors against disk for changes or missing targets |
| `save_module_summary` | Persist a concise summary & key symbols for a folder or file |
| `list_decisions` | Filter decisions by status, strength, or path prefix |
| `get_history` | Inspect append-only revision history and field-level diffs for briefs, decisions, or summaries |
| `restore_version` | Non-destructively restore a prior version (recorded as a new version) |
| `sync_project_export` | Export/import JSON snapshots (including revision history) strictly outside the target repo |

**Resource template:** `memoria://projects/{project}/brief`

*(Project deletion is intentionally excluded from MCP and only available via the Web UI / `DELETE /api/projects/:project`.)*

---

## CLI Reference

```bash
memoria init [project] [--path <dir>]                       # Register a local repo (read-only)
memoria brief <project>                                     # Print brief, architecture & active decisions
memoria list <project> [--status <active|drifted|...>]      # List decisions
memoria drift <project> [--no-persist]                      # Check anchor hashes (exits 2 on drift)
memoria history <project> <brief|decision|summary> [ref]    # Show version history & diffs
memoria export <project> [--out <file>]                     # Export JSON outside the repo
memoria import <project> [--in <file>]                      # Import external JSON snapshot
memoria rules                                               # Print docs/AGENT_RULES.md
memoria serve                                               # Start Web UI + Streamable HTTP MCP + REST
```

---

## Configuration

See [.env.example](.env.example) for all environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `MEMORIA_DB_PATH` | `~/.memoria/memoria.db` | SQLite database file path |
| `MEMORIA_EXPORT_DIR` | `~/.memoria/exports` | Default directory for external JSON exports |
| `MEMORIA_HOST` | `127.0.0.1` | Bind host for HTTP mode |
| `MEMORIA_PORT` | `8185` | Bind port for HTTP mode |
| `MEMORIA_API_KEY` | _(unset)_ | Optional Bearer token for HTTP endpoints |
| `MEMORIA_READ_ONLY` | `false` | Freeze database writes for reproducible comparisons |
| `MEMORIA_OLLAMA_URL` | _(unset)_ | Optional local Ollama base URL for hybrid semantic search |
| `MEMORIA_EMBED_MODEL` | `nomic-embed-text` | Ollama embedding model name |
| `MEMORIA_LOG_LEVEL` | `info` | Pino log level (`trace`..`fatal`, `silent`) |

---

## Development

```bash
pnpm run install:all  # Install server + web UI dependencies
pnpm run lint         # TypeScript typecheck
pnpm run build        # Build backend (dist/) and Web UI (web/dist/)
pnpm run dev:web      # Run Web UI with Vite hot reload (proxied to :8185)
pnpm test             # Run Vitest suite
```

## License

[MIT](LICENSE)
