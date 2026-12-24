import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import express from "express";
import { config, type MemoriaConfig } from "./config.js";
import { logger } from "./logger.js";
import { registerMemoriaMcp } from "./mcp/register.js";
import { MemoriaStore } from "./services/store.js";
import type { DecisionStatus, DecisionStrength, RevisionEntityType } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(__dirname, "../web/dist");

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createAuthMiddleware(apiKey: string | null) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!apiKey) {
      next();
      return;
    }
    const auth = req.headers.authorization ?? "";
    const expected = `Bearer ${apiKey}`;
    if (!timingSafeEqual(auth, expected)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    next();
  };
}

function sendError(res: express.Response, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes("not registered") || message.includes("not found")) {
    res.status(404).json({ error: message });
    return;
  }
  if (message.includes("read-only mode")) {
    res.status(403).json({ error: message });
    return;
  }
  if (
    message.includes("required") ||
    message.includes("Invalid") ||
    message.includes("Path traversal") ||
    message.includes("Refusing to write export")
  ) {
    res.status(400).json({ error: message });
    return;
  }
  logger.error({ err }, "HTTP handler error");
  res.status(500).json({ error: message });
}

export function createMemoriaApp(store: MemoriaStore, cfg: MemoriaConfig = config): express.Express {
  const app = express();
  app.use(express.json({ limit: "10mb" }));

  const auth = createAuthMiddleware(cfg.apiKey);
  const transports = new Map<string, StreamableHTTPServerTransport>();

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      readOnly: store.readOnly,
      dbPath: store.dbPath,
      ollamaEnabled: store.embeddings.enabled,
    });
  });

  // Modern Streamable HTTP MCP endpoint
  app.post("/mcp", auth, async (req, res) => {
    try {
      const sessionId = req.headers["mcp-session-id"];
      const id = typeof sessionId === "string" ? sessionId : undefined;

      if (id && transports.has(id)) {
        await transports.get(id)!.handleRequest(req, res, req.body);
        return;
      }

      if (!id && isInitializeRequest(req.body)) {
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => crypto.randomUUID(),
          onsessioninitialized: (newSessionId) => {
            transports.set(newSessionId, transport);
          },
        });
        transport.onclose = () => {
          if (transport.sessionId) {
            transports.delete(transport.sessionId);
          }
        };

        const mcpServer = new McpServer({ name: "memoria", version: "0.1.0" });
        registerMemoriaMcp(mcpServer, store);
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, req.body);
        return;
      }

      res.status(400).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Bad Request: missing or invalid MCP session ID" },
        id: null,
      });
    } catch (err) {
      logger.error({ err }, "MCP POST error");
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  });

  app.get("/mcp", auth, async (req, res) => {
    const sessionId = req.headers["mcp-session-id"];
    const id = typeof sessionId === "string" ? sessionId : undefined;
    if (!id || !transports.has(id)) {
      res.status(400).json({ error: "Invalid or missing mcp-session-id header" });
      return;
    }
    await transports.get(id)!.handleRequest(req, res);
  });

  app.delete("/mcp", auth, async (req, res) => {
    const sessionId = req.headers["mcp-session-id"];
    const id = typeof sessionId === "string" ? sessionId : undefined;
    if (!id || !transports.has(id)) {
      res.status(400).json({ error: "Invalid or missing mcp-session-id header" });
      return;
    }
    await transports.get(id)!.handleRequest(req, res);
  });

  // REST API for scripts, benchmark harnesses, or UIs
  const api = express.Router();
  api.use(auth);

  api.get("/projects", (_req, res) => {
    try {
      res.json({ projects: store.listProjects() });
    } catch (err) {
      sendError(res, err);
    }
  });

  api.post("/projects", (req, res) => {
    try {
      const { name, rootPath, brief, architecture, conventions, stack } = req.body ?? {};
      if (!name || !rootPath) {
        res.status(400).json({ error: "name and rootPath are required" });
        return;
      }
      const project = store.initProject({ name, rootPath, brief, architecture, conventions, stack });
      res.status(201).json({ project });
    } catch (err) {
      sendError(res, err);
    }
  });

  // UI/REST-only project deletion (intentionally not exposed as an MCP tool)
  api.delete("/projects/:project", (req, res) => {
    try {
      const deleted = store.deleteProject(req.params.project);
      res.json({ deleted });
    } catch (err) {
      sendError(res, err);
    }
  });

  api.get("/projects/:project/brief", (req, res) => {
    try {
      res.json(store.getProjectBrief(req.params.project));
    } catch (err) {
      sendError(res, err);
    }
  });

  api.put("/projects/:project/brief", (req, res) => {
    try {
      const project = store.updateProjectBrief({ project: req.params.project, ...(req.body ?? {}) });
      res.json({ project });
    } catch (err) {
      sendError(res, err);
    }
  });

  api.get("/projects/:project/decisions", (req, res) => {
    try {
      const status = typeof req.query.status === "string" ? (req.query.status as DecisionStatus) : undefined;
      const strength = typeof req.query.strength === "string" ? (req.query.strength as DecisionStrength) : undefined;
      const pathPrefix = typeof req.query.pathPrefix === "string" ? req.query.pathPrefix : undefined;
      const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
      res.json({
        project: req.params.project,
        decisions: store.listDecisions(req.params.project, { status, strength, pathPrefix, limit }),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  api.post("/projects/:project/decisions", async (req, res) => {
    try {
      const result = await store.recordDecision({ project: req.params.project, ...(req.body ?? {}) });
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  api.patch("/projects/:project/decisions/:code", async (req, res) => {
    try {
      const result = await store.updateDecision({
        project: req.params.project,
        code: req.params.code,
        ...(req.body ?? {}),
      });
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  api.post("/projects/:project/context", (req, res) => {
    try {
      const { paths, symbol, includeProjectWide } = req.body ?? {};
      if (!Array.isArray(paths) || paths.length === 0) {
        res.status(400).json({ error: "paths must be a non-empty string array" });
        return;
      }
      res.json(store.getCodeContext(req.params.project, paths, { symbol, includeProjectWide }));
    } catch (err) {
      sendError(res, err);
    }
  });

  api.post("/projects/:project/search", async (req, res) => {
    try {
      const { query, includeInactive, limit } = req.body ?? {};
      if (!query || typeof query !== "string") {
        res.status(400).json({ error: "query is required" });
        return;
      }
      const results = await store.searchMemory(req.params.project, query, { includeInactive, limit });
      res.json({ project: req.params.project, query, results });
    } catch (err) {
      sendError(res, err);
    }
  });

  api.post("/projects/:project/drift", (req, res) => {
    try {
      const persist = req.body?.persist !== undefined ? Boolean(req.body.persist) : true;
      res.json(store.checkDrift(req.params.project, { persist }));
    } catch (err) {
      sendError(res, err);
    }
  });

  api.get("/projects/:project/summaries", (req, res) => {
    try {
      const brief = store.getProjectBrief(req.params.project);
      res.json({ project: req.params.project, summaries: brief.moduleSummaries });
    } catch (err) {
      sendError(res, err);
    }
  });

  api.post("/projects/:project/summaries", async (req, res) => {
    try {
      const summary = await store.saveModuleSummary({
        project: req.params.project,
        ...(req.body ?? {}),
      });
      res.status(201).json({ summary });
    } catch (err) {
      sendError(res, err);
    }
  });

  api.get("/projects/:project/history", (req, res) => {
    try {
      const rawType = typeof req.query.entityType === "string" ? req.query.entityType : "";
      if (!["project_brief", "decision", "summary"].includes(rawType)) {
        res.status(400).json({ error: "entityType must be project_brief, decision, or summary" });
        return;
      }
      const entityRef = typeof req.query.entityRef === "string" ? req.query.entityRef : undefined;
      const revisions = store.getHistory(req.params.project, rawType as RevisionEntityType, entityRef);
      res.json({ project: req.params.project, entityType: rawType, entityRef: entityRef ?? null, revisions });
    } catch (err) {
      sendError(res, err);
    }
  });

  api.post("/projects/:project/restore", async (req, res) => {
    try {
      const { entityType, entityRef, targetVersion, recordedBy } = req.body ?? {};
      if (!["project_brief", "decision", "summary"].includes(String(entityType))) {
        res.status(400).json({ error: "entityType must be project_brief, decision, or summary" });
        return;
      }
      const ver = Number(targetVersion);
      if (!Number.isInteger(ver) || ver < 1) {
        res.status(400).json({ error: "targetVersion must be a positive integer" });
        return;
      }
      const restored = await store.restoreVersion(
        req.params.project,
        entityType as RevisionEntityType,
        typeof entityRef === "string" ? entityRef : undefined,
        ver,
        typeof recordedBy === "string" ? recordedBy : "user"
      );
      res.json({ restored });
    } catch (err) {
      sendError(res, err);
    }
  });

  api.post("/projects/:project/export", (req, res) => {
    try {
      const exportPath = typeof req.body?.exportPath === "string" ? req.body.exportPath : undefined;
      res.json(store.exportProject(req.params.project, exportPath));
    } catch (err) {
      sendError(res, err);
    }
  });

  api.post("/projects/:project/import", (req, res) => {
    try {
      const importPath = typeof req.body?.importPath === "string" ? req.body.importPath : undefined;
      res.json(store.importProject(req.params.project, importPath));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.use("/api", api);

  // Serve built human Web UI when present
  const webIndex = path.join(WEB_DIST_DIR, "index.html");
  if (fs.existsSync(webIndex)) {
    app.use(express.static(WEB_DIST_DIR));
    app.get("*", (req, res, next) => {
      if (
        req.path.startsWith("/api") ||
        req.path.startsWith("/mcp") ||
        req.path.startsWith("/health")
      ) {
        next();
        return;
      }
      res.sendFile(webIndex);
    });
  }

  return app;
}

export async function startHttpServer(cfg: MemoriaConfig = config): Promise<void> {
  const store = new MemoriaStore({
    dbPath: cfg.dbPath,
    exportDir: cfg.exportDir,
    readOnly: cfg.readOnly,
    ollamaUrl: cfg.ollamaUrl,
    embedModel: cfg.embedModel,
  });

  const app = createMemoriaApp(store, cfg);
  const webUiReady = fs.existsSync(path.join(WEB_DIST_DIR, "index.html"));
  const server = app.listen(cfg.port, cfg.host, () => {
    logger.info(
      {
        uiUrl: webUiReady ? `http://${cfg.host}:${cfg.port}` : null,
        mcpEndpoint: `http://${cfg.host}:${cfg.port}/mcp`,
        dbPath: cfg.dbPath,
        readOnly: cfg.readOnly,
        authEnabled: Boolean(cfg.apiKey),
        ollamaEnabled: store.embeddings.enabled,
      },
      "Memoria HTTP server running"
    );
  });

  const shutdown = () => {
    server.close(() => {
      try {
        store.close();
      } catch {
        // ignore close errors during shutdown
      }
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

// Run when invoked directly via `node dist/server.js`
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  startHttpServer().catch((err) => {
    logger.fatal({ err }, "Failed to start Memoria HTTP server");
    process.exit(1);
  });
}
