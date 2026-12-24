import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  computeAnchorHash,
  extractSymbolBlock,
  isPathInsideDir,
  matchesGlob,
  normalizeRelativePath,
} from "../src/services/anchors.js";

describe("anchors", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "memoria-anchors-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("normalizeRelativePath", () => {
    it("normalizes slashes and leading ./", () => {
      expect(normalizeRelativePath("./src\\auth\\token.ts")).toBe("src/auth/token.ts");
    });

    it("rejects absolute paths and traversal", () => {
      expect(() => normalizeRelativePath("/etc/passwd")).toThrow();
      expect(() => normalizeRelativePath("../secret.ts")).toThrow();
      expect(() => normalizeRelativePath("src/../../secret.ts")).toThrow();
      expect(() => normalizeRelativePath(".")).toThrow();
    });
  });

  describe("matchesGlob", () => {
    it("supports **, *, and ? patterns", () => {
      expect(matchesGlob("src/auth/verify.ts", "src/auth/**")).toBe(true);
      expect(matchesGlob("src/auth/sub/verify.ts", "src/auth/**/*.ts")).toBe(true);
      expect(matchesGlob("src/auth.ts", "src/auth/**")).toBe(false);
      expect(matchesGlob("src/a.ts", "src/?.ts")).toBe(true);
      expect(matchesGlob("src/ab.ts", "src/?.ts")).toBe(false);
      expect(matchesGlob("src/verify.ts", "src/*.ts")).toBe(true);
      expect(matchesGlob("src/nested/verify.ts", "src/*.ts")).toBe(false);
    });
  });

  describe("isPathInsideDir", () => {
    it("detects paths inside and outside a directory including non-existent targets", () => {
      const repoDir = path.join(tmpDir, "repo");
      const externalDir = path.join(tmpDir, "exports");
      fs.mkdirSync(repoDir, { recursive: true });
      fs.mkdirSync(externalDir, { recursive: true });

      expect(isPathInsideDir(path.join(repoDir, "decisions.json"), repoDir)).toBe(true);
      expect(isPathInsideDir(path.join(repoDir, "sub", "deep", "decisions.json"), repoDir)).toBe(true);
      expect(isPathInsideDir(path.join(externalDir, "decisions.json"), repoDir)).toBe(false);
    });
  });

  describe("extractSymbolBlock", () => {
    it("extracts TypeScript functions and ignores unrelated comments/strings with braces", () => {
      const code = [
        "export function helper() {",
        "  return 1;",
        "}",
        "",
        "export async function verifyToken(token: string): Promise<boolean> {",
        "  const note = 'ignore } brace in string'; // ignore } comment",
        "  if (!token) {",
        "    return false;",
        "  }",
        "  return token.length > 5;",
        "}",
        "",
        "export const after = 42;",
      ].join("\n");

      const block = extractSymbolBlock(code, "verifyToken", "src/auth.ts");
      expect(block).not.toBeNull();
      expect(block!.startLine).toBe(5);
      expect(block!.endLine).toBe(11);
      expect(block!.text).toContain("token.length > 5");
      expect(block!.text).not.toContain("export const after");
    });

    it("extracts Python functions using indentation", () => {
      const code = [
        "def first():",
        "    return 1",
        "",
        "async def verify_token(token: str) -> bool:",
        "    # comment line",
        "    if not token:",
        "        return False",
        "    return True",
        "",
        "def last():",
        "    return 2",
      ].join("\n");

      const block = extractSymbolBlock(code, "verify_token", "auth.py");
      expect(block).not.toBeNull();
      expect(block!.startLine).toBe(4);
      expect(block!.endLine).toBe(8);
      expect(block!.text).toContain("return True");
      expect(block!.text).not.toContain("def last");
    });

    it("extracts Go functions and Rust functions", () => {
      const goCode = [
        "package auth",
        "",
        "func (s *Service) Verify(tok string) bool {",
        "    return len(tok) > 0",
        "}",
        "",
        "func Other() {}",
      ].join("\n");
      const goBlock = extractSymbolBlock(goCode, "Verify", "auth.go");
      expect(goBlock?.startLine).toBe(3);
      expect(goBlock?.endLine).toBe(5);

      const rustCode = [
        "pub fn verify_token(tok: &str) -> bool {",
        "    !tok.is_empty()",
        "}",
        "",
        "pub struct Config {}",
      ].join("\n");
      const rustBlock = extractSymbolBlock(rustCode, "verify_token", "auth.rs");
      expect(rustBlock?.startLine).toBe(1);
      expect(rustBlock?.endLine).toBe(3);
    });
  });

  describe("computeAnchorHash", () => {
    it("keeps symbol hash stable when unrelated lines change, changes when symbol body changes", () => {
      const file = path.join(tmpDir, "auth.ts");
      fs.writeFileSync(
        file,
        [
          "export function untouched() {",
          "  return 'a';",
          "}",
          "",
          "export function verifyToken(t: string) {",
          "  return t === 'ok';",
          "}",
        ].join("\n")
      );

      const initial = computeAnchorHash(tmpDir, {
        type: "symbol",
        path: "auth.ts",
        symbol: "verifyToken",
      });
      expect(initial.found).toBe(true);
      expect(initial.hash).toBeTruthy();

      // Edit unrelated function and shift lines down
      fs.writeFileSync(
        file,
        [
          "// new header comment",
          "export function untouched() {",
          "  return 'modified';",
          "}",
          "",
          "export function verifyToken(t: string) {",
          "  return t === 'ok';",
          "}",
        ].join("\n")
      );

      const shifted = computeAnchorHash(tmpDir, {
        type: "symbol",
        path: "auth.ts",
        symbol: "verifyToken",
      });
      expect(shifted.found).toBe(true);
      expect(shifted.hash).toBe(initial.hash);
      expect(shifted.startLine).toBe(6);

      // Edit anchored symbol body
      fs.writeFileSync(
        file,
        [
          "// new header comment",
          "export function untouched() {",
          "  return 'modified';",
          "}",
          "",
          "export function verifyToken(t: string) {",
          "  return t.length > 10;",
          "}",
        ].join("\n")
      );

      const changed = computeAnchorHash(tmpDir, {
        type: "symbol",
        path: "auth.ts",
        symbol: "verifyToken",
      });
      expect(changed.found).toBe(true);
      expect(changed.hash).not.toBe(initial.hash);
    });

    it("reports missing file and missing symbol cleanly", () => {
      const file = path.join(tmpDir, "empty.ts");
      fs.writeFileSync(file, "export const x = 1;\n");

      expect(
        computeAnchorHash(tmpDir, { type: "file", path: "missing.ts" })
      ).toMatchObject({ found: false, reason: "file_missing" });

      expect(
        computeAnchorHash(tmpDir, { type: "symbol", path: "empty.ts", symbol: "doesNotExist" })
      ).toMatchObject({ found: false, reason: "symbol_not_found" });
    });
  });
});
