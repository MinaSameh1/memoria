import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerMemoriaMcp } from "../src/mcp/register.js";
import { MemoriaStore } from "../src/services/store.js";

describe("MCP server integration", () => {
  let tmpDir: string;
  let repoDir: string;
  let exportDir: string;
  let store: MemoriaStore;
  let server: McpServer;
  let client: Client;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "memoria-mcp-"));
    repoDir = path.join(tmpDir, "demo-app");
    exportDir = path.join(tmpDir, "exports");

    fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "ARCHITECTURE.md"), "# Arch\n\nEvent-driven pipeline.");
    fs.writeFileSync(
      path.join(repoDir, "src", "worker.ts"),
      "export function runJob(id: string) {\n  return id;\n}\n"
    );

    store = new MemoriaStore({
      dbPath: path.join(tmpDir, "memoria.db"),
      exportDir,
    });

    server = new McpServer({ name: "memoria", version: "0.1.0" });
    registerMemoriaMcp(server, store);

    client = new Client({ name: "test-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });

  afterEach(async () => {
    await client.close();
    await server.close();
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("exposes all core tools and serves brief resource end-to-end", async () => {
    const toolList = await client.listTools();
    const names = toolList.tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "check_drift",
      "get_code_context",
      "get_history",
      "get_project_brief",
      "init_project",
      "list_decisions",
      "record_decision",
      "restore_version",
      "save_module_summary",
      "search_memory",
      "sync_project_export",
      "update_decision",
      "update_project_brief",
    ]);

    const initRes = await client.callTool({
      name: "init_project",
      arguments: { name: "demo-app", rootPath: repoDir },
    });
    expect(initRes.isError).not.toBe(true);
    const initText = (initRes.content as Array<{ type: string; text: string }>)[0].text;
    expect(initText).toContain("Event-driven pipeline.");

    const recRes = await client.callTool({
      name: "record_decision",
      arguments: {
        project: "demo-app",
        title: "Keep runJob sequential",
        decision: "Process jobs one at a time",
        rationale: "Upstream rate limit rejects parallel bursts",
        strength: "preference",
        revisitWhen: "Upstream introduces batch endpoint",
        anchors: [{ type: "symbol", path: "src/worker.ts", symbol: "runJob" }],
        recordedBy: "local-test-model",
      },
    });
    expect(recRes.isError).not.toBe(true);
    expect((recRes.content as Array<{ type: string; text: string }>)[0].text).toContain("DEC-001");

    const ctxRes = await client.callTool({
      name: "get_code_context",
      arguments: { project: "demo-app", paths: ["src/worker.ts"], symbol: "runJob" },
    });
    const ctxText = (ctxRes.content as Array<{ type: string; text: string }>)[0].text;
    expect(ctxText).toContain("DEC-001");
    expect(ctxText).toContain("not blind dogma");

    const resource = await client.readResource({ uri: "memoria://projects/demo-app/brief" });
    const briefText = resource.contents[0].text as string;
    expect(briefText).toContain("# Project Brief: demo-app");
    expect(briefText).toContain("Event-driven pipeline.");
    expect(briefText).toContain("DEC-001");

    const exportRes = await client.callTool({
      name: "sync_project_export",
      arguments: { project: "demo-app", mode: "export" },
    });
    expect(exportRes.isError).not.toBe(true);
    expect((exportRes.content as Array<{ type: string; text: string }>)[0].text).toContain(exportDir);

    const editRes = await client.callTool({
      name: "update_decision",
      arguments: {
        project: "demo-app",
        code: "DEC-001",
        decision: "Process jobs with concurrency 2",
        changeSummary: "Tested small concurrency",
        recordedBy: "tester",
      },
    });
    expect(editRes.isError).not.toBe(true);
    expect((editRes.content as Array<{ type: string; text: string }>)[0].text).toContain("(v2)");

    const historyRes = await client.callTool({
      name: "get_history",
      arguments: { project: "demo-app", entityType: "decision", entityRef: "DEC-001" },
    });
    const historyText = (historyRes.content as Array<{ type: string; text: string }>)[0].text;
    expect(historyText).toContain("v2");
    expect(historyText).toContain("v1");
    expect(historyText).toContain("decision");

    const restoreRes = await client.callTool({
      name: "restore_version",
      arguments: {
        project: "demo-app",
        entityType: "decision",
        entityRef: "DEC-001",
        targetVersion: 1,
        recordedBy: "tester",
      },
    });
    expect(restoreRes.isError).not.toBe(true);
    expect((restoreRes.content as Array<{ type: string; text: string }>)[0].text).toContain("v3");
  });
});
