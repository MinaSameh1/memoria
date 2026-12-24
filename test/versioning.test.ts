import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoriaStore } from "../src/services/store.js";

describe("versioning and history", () => {
  let tmpDir: string;
  let repoDir: string;
  let exportDir: string;
  let dbPath: string;
  let store: MemoriaStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "memoria-versioning-"));
    repoDir = path.join(tmpDir, "repo");
    exportDir = path.join(tmpDir, "exports");
    dbPath = path.join(tmpDir, "memoria.db");

    fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "ARCHITECTURE.md"), "# Arch v1\n\nSimple monolith.");
    fs.writeFileSync(
      path.join(repoDir, "src", "app.ts"),
      "export function start() {\n  return 'ok';\n}\nexport function stop() {\n  return 'bye';\n}\n"
    );

    store = new MemoriaStore({ dbPath, exportDir });
  });

  afterEach(() => {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("versions project brief updates and restores non-destructively", async () => {
    const p1 = store.initProject({ name: "proj", rootPath: repoDir, brief: "Initial overview" });
    expect(p1.version).toBe(1);

    const p2 = store.updateProjectBrief({
      project: "proj",
      brief: "Revised overview",
      architecture: "# Arch v2\n\nModular services.",
      conventions: ["Prefer explicit types"],
      changeSummary: "Refined architecture",
      recordedBy: "human-ui",
    });
    expect(p2.version).toBe(2);

    const histBefore = store.getHistory("proj", "project_brief");
    expect(histBefore.map((h) => h.version)).toEqual([2, 1]);
    expect(histBefore[0].diffs.map((d) => d.field)).toEqual(
      expect.arrayContaining(["brief", "architecture", "conventions"])
    );
    expect(histBefore[1].diffs).toEqual([]);

    const restored = (await store.restoreVersion("proj", "project_brief", undefined, 1, "human-ui")) as {
      version: number;
      brief: string;
      architecture: string;
    };
    expect(restored.version).toBe(3);
    expect(restored.brief).toBe("Initial overview");
    expect(restored.architecture).toContain("Simple monolith.");

    const histAfter = store.getHistory("proj", "project_brief");
    expect(histAfter.map((h) => h.version)).toEqual([3, 2, 1]);
    expect(histAfter[0].changeSummary).toBe("Restored from v1");
  });

  it("versions full decision edits including anchor changes and restores FTS5 + anchors", async () => {
    store.initProject({ name: "proj", rootPath: repoDir });

    const created = await store.recordDecision({
      project: "proj",
      title: "Graceful startup",
      decision: "Run start() synchronously",
      rationale: "Deterministic boot order",
      anchors: [{ type: "symbol", path: "src/app.ts", symbol: "start" }],
      recordedBy: "claude",
    });
    expect(created.decision.version).toBe(1);

    const edited = await store.updateDecision({
      project: "proj",
      code: "DEC-001",
      title: "Async startup",
      decision: "Await start() with timeout",
      rationale: "Prevent hanging boots",
      constraints: ["5s boot timeout"],
      anchors: [{ type: "symbol", path: "src/app.ts", symbol: "stop" }],
      changeSummary: "Switched strategy",
      recordedBy: "human-ui",
    });
    expect(edited.decision.version).toBe(2);
    expect(edited.decision.anchors[0].symbol).toBe("stop");

    const hist = store.getHistory("proj", "decision", "DEC-001");
    expect(hist[0].diffs.map((d) => d.field)).toEqual(
      expect.arrayContaining(["title", "decision", "rationale", "constraints", "anchors"])
    );

    const restored = (await store.restoreVersion("proj", "decision", "DEC-001", 1, "human-ui")) as {
      version: number;
      title: string;
      anchors: Array<{ symbol: string | null }>;
    };
    expect(restored.version).toBe(3);
    expect(restored.title).toBe("Graceful startup");
    expect(restored.anchors[0].symbol).toBe("start");

    const hits = await store.searchMemory("proj", "Deterministic");
    expect(hits[0].decision?.code).toBe("DEC-001");
  });

  it("versions module summaries and supports non-destructive restore", async () => {
    store.initProject({ name: "proj", rootPath: repoDir });
    const s1 = await store.saveModuleSummary({
      project: "proj",
      path: "src",
      summary: "Core runtime entrypoint.",
      keySymbols: ["start"],
    });
    expect(s1.version).toBe(1);

    const s2 = await store.saveModuleSummary({
      project: "proj",
      path: "src",
      summary: "Lifecycle hooks for start and stop.",
      keySymbols: ["start", "stop"],
      changeSummary: "Documented stop()",
    });
    expect(s2.version).toBe(2);

    const restored = (await store.restoreVersion("proj", "summary", "src", 1, "human-ui")) as {
      version: number;
      summary: string;
      keySymbols: string[];
    };
    expect(restored.version).toBe(3);
    expect(restored.summary).toBe("Core runtime entrypoint.");
    expect(restored.keySymbols).toEqual(["start"]);
  });

  it("exports schemaVersion 2 with full revision history and imports legacy schemaVersion 1", async () => {
    store.initProject({ name: "proj", rootPath: repoDir, brief: "v1 brief" });
    store.updateProjectBrief({ project: "proj", brief: "v2 brief", changeSummary: "Updated" });
    await store.recordDecision({
      project: "proj",
      title: "Keep small",
      decision: "Minimal deps",
      rationale: "Easy maintenance",
    });

    const exported = store.exportProject("proj");
    const json = JSON.parse(fs.readFileSync(exported.path, "utf-8"));
    expect(json.schemaVersion).toBe(2);
    expect(json.revisions.length).toBeGreaterThanOrEqual(3);

    // Import v2 into fresh DB
    const db2 = new MemoriaStore({ dbPath: path.join(tmpDir, "db2.db"), exportDir });
    try {
      db2.importProject("proj", exported.path);
      const briefHist = db2.getHistory("proj", "project_brief");
      expect(briefHist.map((r) => r.version)).toEqual([2, 1]);
      expect(db2.getProjectBrief("proj").project.version).toBe(2);
    } finally {
      db2.close();
    }

    // Legacy v1 import (no revisions array, no version fields)
    const legacyPath = path.join(tmpDir, "legacy.json");
    const legacy = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      project: {
        name: "legacy-proj",
        rootPath: null,
        brief: "Legacy brief",
        architecture: "",
        architectureSource: null,
        stack: [],
        conventions: [],
        nextDecisionSeq: 2,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      decisions: [
        {
          id: "legacy-proj:DEC-001",
          code: "DEC-001",
          title: "Old decision",
          decision: "Keep compat",
          rationale: "No data loss",
          rejectedAlternatives: [],
          constraints: [],
          strength: "preference",
          revisitWhen: "",
          status: "active",
          supersededBy: null,
          tags: [],
          commitSha: null,
          recordedBy: "user",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          anchors: [],
        },
      ],
      links: [],
      moduleSummaries: [],
    };
    fs.writeFileSync(legacyPath, JSON.stringify(legacy));

    const db3 = new MemoriaStore({ dbPath: path.join(tmpDir, "db3.db"), exportDir });
    try {
      db3.importProject("legacy-proj", legacyPath);
      expect(db3.getHistory("legacy-proj", "project_brief")).toHaveLength(1);
      expect(db3.getHistory("legacy-proj", "decision", "DEC-001")).toHaveLength(1);
    } finally {
      db3.close();
    }
  });

  it("blocks restoreVersion in read-only mode while allowing getHistory", async () => {
    store.initProject({ name: "proj", rootPath: repoDir, brief: "v1" });
    store.updateProjectBrief({ project: "proj", brief: "v2" });
    store.close();

    const ro = new MemoriaStore({ dbPath, exportDir, readOnly: true });
    try {
      expect(ro.getHistory("proj", "project_brief")).toHaveLength(2);
      await expect(ro.restoreVersion("proj", "project_brief", undefined, 1)).rejects.toThrow(
        /read-only/i
      );
    } finally {
      ro.close();
    }

    store = new MemoriaStore({ dbPath, exportDir });
  });
});
