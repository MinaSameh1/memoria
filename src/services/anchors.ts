import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AnchorType, DriftReason } from "../types.js";

export interface SymbolBlock {
  text: string;
  startLine: number;
  endLine: number;
}

export interface AnchorHashResult {
  found: boolean;
  hash: string | null;
  startLine: number | null;
  endLine: number | null;
  reason?: DriftReason;
}

export function sha256Hex(content: string): string {
  return crypto.createHash("sha256").update(content.replace(/\r\n/g, "\n"), "utf-8").digest("hex");
}

export function normalizeRelativePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error("Anchor path must not be empty.");
  }
  if (trimmed.includes("\0")) {
    throw new Error(`Invalid anchor path: ${rawPath}`);
  }

  const posix = trimmed.replace(/\\/g, "/");
  if (posix.startsWith("/") || /^[a-zA-Z]:\//.test(posix)) {
    throw new Error(`Anchor path must be relative to the project root: ${rawPath}`);
  }

  const normalized = path.posix.normalize(posix).replace(/^\.\//, "").replace(/\/+$/, "");
  if (normalized === "" || normalized === ".") {
    throw new Error(`Anchor path must reference a file, directory, or glob: ${rawPath}`);
  }
  if (normalized === ".." || normalized.startsWith("../")) {
    throw new Error(`Path traversal is not allowed in anchor path: ${rawPath}`);
  }

  return normalized;
}

export function resolveSafeFilePath(rootPath: string, relativePath: string): string {
  const normalized = normalizeRelativePath(relativePath);
  const resolvedRoot = path.resolve(rootPath);
  const target = path.resolve(resolvedRoot, normalized);
  const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  if (target !== resolvedRoot && !target.startsWith(rootWithSep)) {
    throw new Error(`Path traversal detected: ${relativePath}`);
  }
  return target;
}

export function isPathInsideDir(candidatePath: string, dirPath: string): boolean {
  const resolvedDir = path.resolve(dirPath);
  const resolvedCandidate = path.resolve(candidatePath);
  const realDir = fs.existsSync(resolvedDir) ? fs.realpathSync(resolvedDir) : resolvedDir;

  // Walk up to the nearest existing ancestor for realpath comparison when target doesn't exist yet
  let realCandidate = resolvedCandidate;
  if (fs.existsSync(resolvedCandidate)) {
    realCandidate = fs.realpathSync(resolvedCandidate);
  } else {
    let current = path.dirname(resolvedCandidate);
    const tail: string[] = [path.basename(resolvedCandidate)];
    while (!fs.existsSync(current) && path.dirname(current) !== current) {
      tail.unshift(path.basename(current));
      current = path.dirname(current);
    }
    if (fs.existsSync(current)) {
      realCandidate = path.join(fs.realpathSync(current), ...tail);
    }
  }

  const dirWithSep = realDir.endsWith(path.sep) ? realDir : realDir + path.sep;
  return realCandidate === realDir || realCandidate.startsWith(dirWithSep);
}

export function matchesGlob(filePath: string, pattern: string): boolean {
  const normFile = filePath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  const normPattern = pattern.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");

  let regexStr = "^";
  let i = 0;
  while (i < normPattern.length) {
    const ch = normPattern[i];
    if (ch === "*") {
      if (normPattern[i + 1] === "*") {
        // Consume consecutive '*'
        while (normPattern[i] === "*") i++;
        if (normPattern[i] === "/") {
          i++;
          regexStr += "(?:.*/)?";
        } else {
          regexStr += ".*";
        }
      } else {
        i++;
        regexStr += "[^/]*";
      }
    } else if (ch === "?") {
      i++;
      regexStr += "[^/]";
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      i++;
      regexStr += `\\${ch}`;
    } else {
      i++;
      regexStr += ch;
    }
  }
  regexStr += "$";

  return new RegExp(regexStr).test(normFile);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripBraceNoise(line: string, state: { inBlockComment: boolean }): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1];

    if (state.inBlockComment) {
      if (ch === "*" && next === "/") {
        state.inBlockComment = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      state.inBlockComment = true;
      i += 2;
      continue;
    }

    if (ch === "/" && next === "/") {
      break;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i++;
      while (i < line.length) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

function extractBraceBlock(lines: string[], startIndex: number): SymbolBlock {
  const state = { inBlockComment: false };
  let braceDepth = 0;
  let sawOpenBrace = false;

  for (let i = startIndex; i < lines.length; i++) {
    const cleaned = stripBraceNoise(lines[i], state);
    for (const ch of cleaned) {
      if (ch === "{") {
        braceDepth++;
        sawOpenBrace = true;
      } else if (ch === "}") {
        braceDepth--;
      }
    }

    if (sawOpenBrace && braceDepth <= 0) {
      return {
        text: lines.slice(startIndex, i + 1).join("\n"),
        startLine: startIndex + 1,
        endLine: i + 1,
      };
    }

    // Handle single-statement declarations without braces (e.g., `type Foo = string;`)
    if (!sawOpenBrace && i > startIndex && cleaned.trim().endsWith(";")) {
      return {
        text: lines.slice(startIndex, i + 1).join("\n"),
        startLine: startIndex + 1,
        endLine: i + 1,
      };
    }
    if (!sawOpenBrace && i === startIndex && cleaned.trim().endsWith(";")) {
      return {
        text: lines[startIndex],
        startLine: startIndex + 1,
        endLine: startIndex + 1,
      };
    }
  }

  return {
    text: lines.slice(startIndex).join("\n"),
    startLine: startIndex + 1,
    endLine: lines.length,
  };
}

function extractPythonBlock(lines: string[], startIndex: number): SymbolBlock {
  const baseIndent = lines[startIndex].match(/^(\s*)/)?.[1].length ?? 0;
  let lastContentIndex = startIndex;

  for (let i = startIndex + 1; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
    if (indent <= baseIndent) {
      break;
    }
    lastContentIndex = i;
  }

  return {
    text: lines.slice(startIndex, lastContentIndex + 1).join("\n"),
    startLine: startIndex + 1,
    endLine: lastContentIndex + 1,
  };
}

export function extractSymbolBlock(content: string, symbolName: string, filePath = ""): SymbolBlock | null {
  const target = symbolName.trim();
  if (!target) return null;

  const normalized = content.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const ext = path.extname(filePath).toLowerCase();
  const escaped = escapeRegex(target);

  // Python patterns
  const pythonPattern = new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+${escaped}\\b`);

  // TS/JS, Go, Rust declaration patterns
  const patterns: RegExp[] = [
    // TS/JS functions, classes, interfaces, types, enums
    new RegExp(
      `^\\s*(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:abstract\\s+)?(?:async\\s+)?(?:function\\*?|class|interface|type|enum)\\s+${escaped}\\b`
    ),
    // TS/JS variable/arrow declarations
    new RegExp(`^\\s*(?:export\\s+)?(?:const|let|var)\\s+${escaped}\\b\\s*(?::[^=]+)?=`),
    // Go func (with optional receiver) and type
    new RegExp(`^\\s*func\\s+(?:\\([^)]*\\)\\s*)?${escaped}\\s*(?:\\[|\\()`),
    new RegExp(`^\\s*type\\s+${escaped}\\b`),
    // Rust fn, struct, enum, trait, impl
    new RegExp(
      `^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?(?:async\\s+)?(?:unsafe\\s+)?(?:fn|struct|enum|trait|type)\\s+${escaped}\\b`
    ),
    new RegExp(`^\\s*impl(?:<[^>]*>)?\\s+(?:[A-Za-z0-9_:<>]+\\s+for\\s+)?${escaped}\\b`),
    // Class / object method definition (JS/TS)
    new RegExp(
      `^\\s*(?:public|private|protected|static|readonly|override|async|get|set|\\s)*${escaped}\\s*(?:<[^>]*>)?\\s*\\([^;]*\\)\\s*(?::\\s*[^{;=]+)?\\{`
    ),
  ];

  // Reject bare control-flow keywords falsely matching the method pattern
  const controlKeywords = new Set(["if", "for", "while", "switch", "catch", "return", "else", "do", "try"]);

  const isPython = ext === ".py";
  if (isPython) {
    for (let i = 0; i < lines.length; i++) {
      if (pythonPattern.test(lines[i])) {
        return extractPythonBlock(lines, i);
      }
    }
    return null;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (pythonPattern.test(line)) {
      return extractPythonBlock(lines, i);
    }
    for (const pattern of patterns) {
      if (pattern.test(line)) {
        if (controlKeywords.has(target) && new RegExp(`^\\s*${escaped}\\s*\\(`).test(line)) {
          continue;
        }
        return extractBraceBlock(lines, i);
      }
    }
  }

  return null;
}

export function computeAnchorHash(
  rootPath: string | null,
  anchor: { type: AnchorType; path: string; symbol?: string | null }
): AnchorHashResult {
  if (anchor.type === "project" || anchor.type === "glob") {
    return { found: true, hash: null, startLine: null, endLine: null };
  }

  if (!rootPath) {
    return { found: false, hash: null, startLine: null, endLine: null, reason: "file_missing" };
  }

  let absPath: string;
  try {
    absPath = resolveSafeFilePath(rootPath, anchor.path);
  } catch {
    return { found: false, hash: null, startLine: null, endLine: null, reason: "file_missing" };
  }

  if (!fs.existsSync(absPath)) {
    return { found: false, hash: null, startLine: null, endLine: null, reason: "file_missing" };
  }

  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    return { found: false, hash: null, startLine: null, endLine: null, reason: "file_missing" };
  }

  const content = fs.readFileSync(absPath, "utf-8").replace(/\r\n/g, "\n");

  if (anchor.type === "file") {
    const lineCount = content === "" ? 0 : content.split("\n").length;
    return {
      found: true,
      hash: sha256Hex(content),
      startLine: lineCount > 0 ? 1 : null,
      endLine: lineCount > 0 ? lineCount : null,
    };
  }

  const symbolName = anchor.symbol?.trim();
  if (!symbolName) {
    return {
      found: false,
      hash: null,
      startLine: null,
      endLine: null,
      reason: "symbol_not_found",
    };
  }

  const block = extractSymbolBlock(content, symbolName, anchor.path);
  if (!block) {
    return {
      found: false,
      hash: null,
      startLine: null,
      endLine: null,
      reason: "symbol_not_found",
    };
  }

  return {
    found: true,
    hash: sha256Hex(block.text),
    startLine: block.startLine,
    endLine: block.endLine,
  };
}
