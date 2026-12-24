import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EmbeddingClient } from "../src/services/embeddings.js";
import { MemoriaStore } from "../src/services/store.js";

function snapshotDirEntries(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true })
    .map((e) => String(e))
    .sort();
}

describe("MemoriaStore", () => {
  let tmpDir: string;
  let repoDir: string;
  let exportDir: string;
  let dbPath: string;
  let store: MemoriaStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "memoria-store-"));
    repoDir = path.join(tmpDir, "sample-repo");
    exportDir = path.join(tmpDir, "external-exports");
    dbPath = path.join(tmpDir, "memoria.db");

    fs.mkdirSync(path.join(repoDir, "src", "auth"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, "package.json"),
      JSON.stringify({ name: "sample-repo", dependencies: { express: "^4.0.0" }, devDependencies: { typescript: "^5.0.0" } })
    );
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Sample Repo\n\nAPI gateway service.");
    fs.writeFileSync(
      path.join(repoDir, "ARCHITECTURE.md"),
      "# Architecture\n\nStrict layered architecture: routes -> services -> store."
    );
    fs.writeFileSync(
      path.join(repoDir, "src", "auth", "verify.ts"),
      [
        "export function helper() {",
        "  return true;",
        "}",
        "",
        "export function verifyToken(token: string): boolean {",
        "  return token.startsWith('tok_');",
        "}",
      ].join("\n")
    );

    store = new MemoriaStore({ dbPath, exportDir });
  });

  afterEach(() => {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("initializes project with auto-detected architecture and stack without writing into repo", () => {
    const before = snapshotDirEntries(repoDir);
    const project = store.initProject({
      name: "sample-repo",
      rootPath: repoDir,
      conventions: ["Keep handlers thin"],
    });
    const after = snapshotDirEntries(repoDir);

    expect(after).toEqual(before);
    expect(project.architectureSource).toBe("ARCHITECTURE.md");
    expect(project.architecture).toContain("Strict layered architecture");
    expect(project.stack).toContain("node");
    expect(project.stack).toContain("typescript");
    expect(project.stack).toContain("express");
    expect(project.conventions).toEqual(["Keep handlers thin"]);
  });

  it("records sequential DEC codes, strength, revisitWhen, and SUPERSEDES links", async () => {
    store.initProject({ name: "sample-repo", rootPath: repoDir });

    const r1 = await store.recordDecision({
      project: "sample-repo",
      title: "Use prefix tokens",
      decision: "Accept tok_ prefix tokens in verifyToken",
      rationale: "Fast MVP check",
      rejectedAlternatives: ["Opaque DB sessions"],
      strength: "historical",
      revisitWhen: "When moving to multi-tenant auth",
      anchors: [{ type: "symbol", path: "src/auth/verify.ts", symbol: "verifyToken" }],
      recordedBy: "claude",
    });
    expect(r1.decision.code).toBe("DEC-001");
    expect(r1.warnings).toHaveLength(0);
    expect(r1.decision.recordedBy).toBe("claude");

    const r2 = await store.recordDecision({
      project: "sample-repo",
      title: "Require HMAC signed tokens",
      decision: "Switch verifyToken to HMAC-SHA256 verification",
      rationale: "Prefix check is spoofable in production",
      strength: "hard_constraint",
      supersedes: "DEC-001",
      anchors: [{ type: "symbol", path: "src/auth/verify.ts", symbol: "verifyToken" }],
      recordedBy: "codex",
    });
    expect(r2.decision.code).toBe("DEC-002");

    const brief = store.getProjectBrief("sample-repo");
    expect(brief.activeDecisions).toHaveLength(1);
    expect(brief.activeDecisions[0].code).toBe("DEC-002");

    const all = store.listDecisions("sample-repo");
    const dec1 = all.find((d) => d.code === "DEC-001")!;
    expect(dec1.status).toBe("superseded");
    expect(dec1.supersededBy).toBe("DEC-002");
    expect(dec1.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fromCode: "DEC-002", toCode: "DEC-001", relation: "SUPERSEDES", direction: "incoming" }),
      ])
    );
  });

  it("matches project, glob, file, and symbol anchors plus module summaries in getCodeContext", async () => {
    store.initProject({ name: "sample-repo", rootPath: repoDir });

    await store.recordDecision({
      project: "sample-repo",
      title: "Project rule",
      decision: "Return structured errors",
      rationale: "Consistent API surface",
      anchors: [{ type: "project" }],
    });
    await store.recordDecision({
      project: "sample-repo",
      title: "Auth glob rule",
      decision: "No plain-text secret logging",
      rationale: "Security hygiene",
      anchors: [{ type: "glob", path: "src/auth/**" }],
    });
    await store.recordDecision({
      project: "sample-repo",
      title: "Verify symbol rule",
      decision: "Constant-time comparison",
      rationale: "Prevent timing attacks",
      strength: "hard_constraint",
      anchors: [{ type: "symbol", path: "src/auth/verify.ts", symbol: "verifyToken" }],
    });
    await store.saveModuleSummary({
      project: "sample-repo",
      path: "src/auth",
      summary: "Token verification and authentication helpers.",
      keySymbols: ["verifyToken"],
    });

    const ctx = store.getCodeContext("sample-repo", ["src/auth/verify.ts"], { symbol: "verifyToken" });
    expect(ctx.decisions.map((d) => d.decision.code)).toEqual(["DEC-003", "DEC-002", "DEC-001"]);
    expect(ctx.moduleSummaries).toHaveLength(1);
    expect(ctx.moduleSummaries[0].path).toBe("src/auth");
    expect(ctx.architectureExcerpt).toContain("Strict layered architecture");
  });

  it("detects symbol drift accurately and clears drift after reverifyAnchors", async () => {
    store.initProject({ name: "sample-repo", rootPath: repoDir });

    await store.recordDecision({
      project: "sample-repo",
      title: "Token verification logic",
      decision: "Check tok_ prefix",
      rationale: "Temporary convention",
      anchors: [{ type: "symbol", path: "src/auth/verify.ts", symbol: "verifyToken" }],
    });

    // Edit unrelated function -> no drift
    const verifyFile = path.join(repoDir, "src", "auth", "verify.ts");
    fs.writeFileSync(
      verifyFile,
      [
        "export function helper() {",
        "  return false;",
        "}",
        "",
        "export function verifyToken(token: string): boolean {",
        "  return token.startsWith('tok_');",
        "}",
      ].join("\n")
    );
    expect(store.checkDrift("sample-repo").drifted).toHaveLength(0);

    // Edit anchored symbol -> drift detected
    fs.writeFileSync(
      verifyFile,
      [
        "export function helper() {",
        "  return false;",
        "}",
        "",
        "export function verifyToken(token: string): boolean {",
        "  return token.length > 20;",
        "}",
      ].join("\n")
    );

    // Live check inside getCodeContext detects drift without mutating
    const liveCtx = store.getCodeContext("sample-repo", ["src/auth/verify.ts"], { symbol: "verifyToken" });
    expect(liveCtx.decisions[0].liveDrift).toHaveLength(1);
    expect(liveCtx.decisions[0].decision.status).toBe("active");

    // Persisted checkDrift marks decision drifted
    const report = store.checkDrift("sample-repo");
    expect(report.drifted).toHaveLength(1);
    expect(report.drifted[0].reason).toBe("changed");
    expect(store.listDecisions("sample-repo", { status: "drifted" })).toHaveLength(1);

    // Re-verifying refreshes hash and restores status to active
    const reverified = await store.updateDecision({
      project: "sample-repo",
      code: "DEC-001",
      reverifyAnchors: true,
      note: "Updated to length check intentionally.",
    });
    expect(reverified.decision.status).toBe("active");
    expect(store.checkDrift("sample-repo").drifted).toHaveLength(0);
  });

  it("handles FTS5 special characters safely and supports hybrid RRF with embeddings", async () => {
    const fakeEmbeddings: EmbeddingClient = {
      enabled: true,
      model: "test-embed",
      async embed(text: string): Promise<Float32Array | null> {
        if (text.toLowerCase().includes("latency") || text.toLowerCase().includes("cache")) {
          return Float32Array.from([1, 0, 0]);
        }
        return Float32Array.from([0, 1, 0]);
      },
    };
    store.close();
    store = new MemoriaStore({ dbPath, exportDir, embeddingClient: fakeEmbeddings });
    store.initProject({ name: "sample-repo", rootPath: repoDir });

    await store.recordDecision({
      project: "sample-repo",
      title: "Cache verification results",
      decision: "Memoize validated tokens for 30s",
      rationale: "Reduce database load under burst traffic",
      anchors: [{ type: "file", path: "src/auth/verify.ts" }],
    });
    await store.recordDecision({
      project: "sample-repo",
      title: "Strict JSON responses",
      decision: "Always return JSON error payloads",
      rationale: "Predictable client parsing",
    });

    // Special characters in query must not throw FTS5 syntax errors
    const pathHits = await store.searchMemory("sample-repo", 'src/auth/verify.ts "DEC-001"');
    expect(pathHits.length).toBeGreaterThan(0);
    expect(pathHits[0].decision?.code).toBe("DEC-001");

    // Semantic-only word ("latency") still finds DEC-001 via vector ranking
    const semHits = await store.searchMemory("sample-repo", "latency");
    expect(semHits[0].decision?.code).toBe("DEC-001");
    expect(semHits[0].vectorRank).toBe(1);
  });

  it("blocks mutations when MEMORIA_READ_ONLY is enabled while keeping deterministic reads", async () => {
    store.initProject({ name: "sample-repo", rootPath: repoDir });
    await store.recordDecision({
      project: "sample-repo",
      title: "Baseline decision",
      decision: "Use SQLite",
      rationale: "Local simplicity",
    });
    store.close();

    const roStore = new MemoriaStore({ dbPath, exportDir, readOnly: true });
    try {
      expect(roStore.getProjectBrief("sample-repo").activeDecisions).toHaveLength(1);
      await expect(
        roStore.recordDecision({
          project: "sample-repo",
          title: "Should fail",
          decision: "Nope",
          rationale: "Read-only",
        })
      ).rejects.toThrow(/read-only/i);
      expect(() => roStore.initProject({ name: "other", rootPath: repoDir })).toThrow(/read-only/i);
      const report = roStore.checkDrift("sample-repo", { persist: true });
      expect(report.persisted).toBe(false);
    } finally {
      roStore.close();
    }

    // Reopen writable for afterEach close()
    store = new MemoriaStore({ dbPath, exportDir });
  });

  it("exports strictly outside target repo and imports idempotently", async () => {
    store.initProject({ name: "sample-repo", rootPath: repoDir });
    await store.recordDecision({
      project: "sample-repo",
      title: "External export test",
      decision: "Keep repos untouched",
      rationale: "Avoid polluting git history",
      anchors: [{ type: "file", path: "src/auth/verify.ts" }],
    });
    await store.saveModuleSummary({
      project: "sample-repo",
      path: "src/auth",
      summary: "Auth subsystem",
    });

    // Reject export inside project repository
    expect(() =>
      store.exportProject("sample-repo", path.join(repoDir, "decisions.json"))
    ).toThrow(/Refusing to write export inside project repository/i);

    const before = snapshotDirEntries(repoDir);
    const exported = store.exportProject("sample-repo");
    const after = snapshotDirEntries(repoDir);
    expect(after).toEqual(before);
    expect(fs.existsSync(exported.path)).toBe(true);
    expect(exported.path.startsWith(exportDir)).toBe(true);

    // Import into a brand-new DB twice to verify idempotency
    const restoredDbPath = path.join(tmpDir, "restored.db");
    const restored = new MemoriaStore({ dbPath: restoredDbPath, exportDir });
    try {
      const imp1 = restored.importProject("sample-repo", exported.path);
      const imp2 = restored.importProject("sample-repo", exported.path);
      expect(imp1.decisionCount).toBe(1);
      expect(imp2.decisionCount).toBe(1);
      const brief = restored.getProjectBrief("sample-repo");
      expect(brief.activeDecisions).toHaveLength(1);
      expect(brief.moduleSummaries).toHaveLength(1);
      expect(brief.project.architecture).toContain("Strict layered architecture");
    } finally {
      restored.close();
    }
  });

  it("deletes a project cleanly from SQLite and FTS5 without touching repo files or exports", async () => {
    store.initProject({ name: "sample-repo", rootPath: repoDir });
    await store.recordDecision({
      project: "sample-repo",
      title: "Delete cascade test",
      decision: "Use foreign key cascades",
      rationale: "Keep DB tidy",
      anchors: [{ type: "file", path: "src/auth/verify.ts" }],
    });
    await store.saveModuleSummary({
      project: "sample-repo",
      path: "src/auth",
      summary: "Auth helpers",
    });

    const beforeRepo = snapshotDirEntries(repoDir);
    const exported = store.exportProject("sample-repo");

    // Verify read-only mode blocks deletion
    store.close();
    const roStore = new MemoriaStore({ dbPath, exportDir, readOnly: true });
    try {
      expect(() => roStore.deleteProject("sample-repo")).toThrow(/read-only/i);
    } finally {
      roStore.close();
    }

    store = new MemoriaStore({ dbPath, exportDir });
    const deleted = store.deleteProject("sample-repo");
    expect(deleted).toEqual({
      name: "sample-repo",
      deletedDecisions: 1,
      deletedSummaries: 1,
    });

    expect(store.listProjects()).toHaveLength(0);
    const ftsCount = store.db
      .prepare(`SELECT COUNT(*) AS cnt FROM memory_fts WHERE project = ?`)
      .get("sample-repo") as { cnt: number };
    const revCount = store.db
      .prepare(`SELECT COUNT(*) AS cnt FROM revisions WHERE project = ?`)
      .get("sample-repo") as { cnt: number };
    const anchorCount = store.db
      .prepare(`SELECT COUNT(*) AS cnt FROM code_anchors WHERE project = ?`)
      .get("sample-repo") as { cnt: number };
    expect(Number(ftsCount.cnt)).toBe(0);
    expect(Number(revCount.cnt)).toBe(0);
    expect(Number(anchorCount.cnt)).toBe(0);

    // Repo and external export must remain untouched
    expect(snapshotDirEntries(repoDir)).toEqual(beforeRepo);
    expect(fs.existsSync(exported.path)).toBe(true);
  });
});
