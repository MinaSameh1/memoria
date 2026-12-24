import fs from "node:fs";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createMemoriaApp } from "../src/server.js";
import { MemoriaStore } from "../src/services/store.js";

describe("HTTP REST API & UI serving", () => {
  let tmpDir: string;
  let repoDir: string;
  let exportDir: string;
  let store: MemoriaStore;
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "memoria-http-"));
    repoDir = path.join(tmpDir, "repo");
    exportDir = path.join(tmpDir, "exports");
    fs.mkdirSync(repoDir, { recursive: true });
    fs.writeFileSync(path.join(repoDir, "README.md"), "# HTTP Test Repo");

    const cfg = loadConfig({
      MEMORIA_DB_PATH: path.join(tmpDir, "memoria.db"),
      MEMORIA_EXPORT_DIR: exportDir,
      MEMORIA_LOG_LEVEL: "silent",
      MEMORIA_OLLAMA_URL: "",
    });
    store = new MemoriaStore({ dbPath: cfg.dbPath, exportDir: cfg.exportDir });
    const app = createMemoriaApp(store, cfg);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("supports project brief, decision edits, history, restore, and external export", async () => {
    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({ status: "ok", readOnly: false });

    const createProj = await fetch(`${baseUrl}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "http-app", rootPath: repoDir }),
    });
    expect(createProj.status).toBe(201);

    const updateBrief = await fetch(`${baseUrl}/api/projects/http-app/brief`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ brief: "Updated via REST", changeSummary: "REST edit" }),
    });
    expect(updateBrief.status).toBe(200);
    expect((await updateBrief.json()).project.version).toBe(2);

    const createDec = await fetch(`${baseUrl}/api/projects/http-app/decisions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Use REST",
        decision: "Expose JSON endpoints",
        rationale: "Easy scripting",
      }),
    });
    expect(createDec.status).toBe(201);

    const editDec = await fetch(`${baseUrl}/api/projects/http-app/decisions/DEC-001`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "Expose typed JSON endpoints", changeSummary: "Clarified" }),
    });
    expect(editDec.status).toBe(200);
    expect((await editDec.json()).decision.version).toBe(2);

    const histRes = await fetch(
      `${baseUrl}/api/projects/http-app/history?entityType=decision&entityRef=DEC-001`
    );
    expect(histRes.status).toBe(200);
    const histJson = (await histRes.json()) as { revisions: Array<{ version: number }> };
    expect(histJson.revisions.map((r) => r.version)).toEqual([2, 1]);

    const restoreRes = await fetch(`${baseUrl}/api/projects/http-app/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entityType: "decision", entityRef: "DEC-001", targetVersion: 1 }),
    });
    expect(restoreRes.status).toBe(200);
    expect((await restoreRes.json()).restored.version).toBe(3);

    const exportRes = await fetch(`${baseUrl}/api/projects/http-app/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(exportRes.status).toBe(200);
    const exportJson = (await exportRes.json()) as { path: string };
    expect(exportJson.path.startsWith(exportDir)).toBe(true);
    expect(fs.existsSync(exportJson.path)).toBe(true);

    // When web/dist has been built, root serves index.html
    const webIndex = path.resolve(process.cwd(), "web/dist/index.html");
    if (fs.existsSync(webIndex)) {
      const uiRes = await fetch(`${baseUrl}/`);
      expect(uiRes.status).toBe(200);
      expect(await uiRes.text()).toContain("Memoria");
    }

    // UI/REST-only project deletion
    const delRes = await fetch(`${baseUrl}/api/projects/http-app`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    expect((await delRes.json()).deleted).toMatchObject({
      name: "http-app",
      deletedDecisions: 1,
      deletedSummaries: 0,
    });

    const listAfter = await fetch(`${baseUrl}/api/projects`);
    expect((await listAfter.json()).projects).toEqual([]);

    const delAgain = await fetch(`${baseUrl}/api/projects/http-app`, { method: "DELETE" });
    expect(delAgain.status).toBe(404);
  });
});
