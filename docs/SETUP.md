# Setup & Multi-Agent Guide

This guide walks through installing Memoria locally, connecting it to multiple AI coding agents against one shared database, and verifying everything end-to-end.

---

## 1. Prerequisites

- **Node.js `>=22.5.0`** (`node -v`) — Memoria uses Node's built-in `node:sqlite` module.
- **pnpm** (`pnpm -v`) — used to install and build both the MCP server and the React Web UI.

Find the absolute path to your `node` binary (recommended when configuring GUI apps or background daemons that may not inherit your shell `$PATH`):

```bash
which node
# Example: /usr/bin/node
```

---

## 2. Install & Build

```bash
git clone https://github.com/<your-username>/Memoria.git
cd Memoria
pnpm run install:all
pnpm run build
pnpm test
```

If you want `memoria` available globally in your terminal:

```bash
pnpm link --global
```

Otherwise, run commands with `node /absolute/path/to/Memoria/dist/cli/index.js <command>`.

---

## 3. Configure Your AI Agents

Using **stdio transport** lets each agent launch Memoria on demand in ~250ms with zero background daemon required. All agents share `~/.memoria/memoria.db` concurrently via SQLite WAL mode (`busy_timeout = 5000`).

### Antigravity (App & `agy` CLI)
Edit `~/.gemini/config/mcp_config.json`:

```json
{
  "mcpServers": {
    "memoria": {
      "command": "/usr/bin/node",
      "args": ["/absolute/path/to/Memoria/dist/index.js"],
      "env": {
        "MEMORIA_DB_PATH": "/home/you/.memoria/memoria.db",
        "MEMORIA_EXPORT_DIR": "/home/you/.memoria/exports"
      }
    }
  }
}
```

### Codex
Append to `~/.codex/config.toml`:

```toml
[mcp_servers.memoria]
command = "/usr/bin/node"
args = ["/absolute/path/to/Memoria/dist/index.js"]

[mcp_servers.memoria.env]
MEMORIA_DB_PATH = "/home/you/.memoria/memoria.db"
MEMORIA_EXPORT_DIR = "/home/you/.memoria/exports"
```

### Claude Code
```bash
claude mcp add memoria \
  -e MEMORIA_DB_PATH="$HOME/.memoria/memoria.db" \
  -e MEMORIA_EXPORT_DIR="$HOME/.memoria/exports" \
  -- /usr/bin/node /absolute/path/to/Memoria/dist/index.js
```

### OpenCode
Add under `"mcp"` in `~/.config/opencode/opencode.json`:

```json
{
  "mcp": {
    "memoria": {
      "type": "local",
      "command": ["/usr/bin/node", "/absolute/path/to/Memoria/dist/index.js"],
      "enabled": true
    }
  }
}
```

### Hermes
Add under `mcp_servers:` in `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  memoria:
    command: /usr/bin/node
    args:
      - /absolute/path/to/Memoria/dist/index.js
    env:
      MEMORIA_DB_PATH: /home/you/.memoria/memoria.db
      MEMORIA_EXPORT_DIR: /home/you/.memoria/exports
    enabled: true
```

### Streamable HTTP (Shared Local Server)
If a client prefers HTTP MCP instead of stdio, start the server:

```bash
node /absolute/path/to/Memoria/dist/cli/index.js serve
```

Then connect the client to `http://127.0.0.1:8185/mcp`. If you set `MEMORIA_API_KEY`, pass `Authorization: Bearer <your-key>`.

---

## 4. Add Agent Workflow Rules

Print the recommended rules snippet:

```bash
node /absolute/path/to/Memoria/dist/cli/index.js rules
```

Paste it into your project's `AGENTS.md` / `CLAUDE.md` or your editor's global instructions. The rules instruct agents to:
1. Call `get_project_brief` at session launch.
2. Call `get_code_context` before editing files.
3. Record non-obvious architectural decisions with `record_decision` and tag `recordedBy`.
4. Challenge and supersede outdated `preference` / `historical` decisions whenever assumptions change or a better solution exists.

---

## 5. First End-to-End Verification

1. **Register a repo (read-only):**
   ```bash
   node dist/cli/index.js init my-app --path /path/to/my-app
   ```
   Verify `git status` inside `/path/to/my-app` shows zero untracked or modified files.

2. **Open the Web UI:**
   ```bash
   node dist/cli/index.js serve
   ```
   Visit `http://127.0.0.1:8185`, inspect **Brief & Architecture**, record a decision anchored to a function (`symbol`), edit it, and check **History** to verify field-level diffs and **Restore**.

3. **Test from two different agents:**
   - Restart/reload your configured agents.
   - Ask Agent A to call `get_project_brief("my-app")` and record a decision with `recordedBy` set to its name.
   - Ask Agent B to call `get_code_context("my-app", ["path/to/file.ts"])` and confirm it sees Agent A's decision immediately.

4. **Optional Git Post-Commit Drift Check:**
   You can run `memoria drift my-app` inside a git hook or CI check—it exits `0` when all anchors match and `2` when anchored code has drifted.

---

## 6. Optional Local Semantic Search (Ollama)

Memoria works out of the box with SQLite FTS5 (`bm25()`) and requires zero AI models. If you also want semantic matching blended via Reciprocal Rank Fusion:

```bash
ollama pull nomic-embed-text
```

Set these environment variables in your MCP config or `.env`:

```bash
MEMORIA_OLLAMA_URL=http://127.0.0.1:11434
MEMORIA_EMBED_MODEL=nomic-embed-text
```

If Ollama is later stopped or unreachable, Memoria logs a debug message and falls back seamlessly to FTS5.

---

## Troubleshooting

- **`ERR_UNKNOWN_BUILTIN_MODULE: node:sqlite`**: Upgrade Node.js to `>=22.5.0`.
- **Client fails to spawn `node`**: Replace `"node"` with the absolute path from `which node` (e.g., `/usr/bin/node`).
- **Stdio MCP client sees invalid JSON**: Never enable stdout logging; Memoria writes all `pino` logs to stderr (`fd 2`).
- **HTTP server returns `401 Unauthorized`**: `MEMORIA_API_KEY` is set on the server—click the key icon in the bottom-left of the Web UI to save your Bearer token locally.
- **HTTP server returns `403` on writes**: `MEMORIA_READ_ONLY=true` is enabled (intended for frozen cross-model benchmarks).
