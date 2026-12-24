import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".venv",
  "venv",
  "target",
  "__pycache__",
  ".next",
  ".turbo",
  "coverage",
]);

const ARCHITECTURE_CANDIDATES = [
  "ARCHITECTURE.md",
  "architecture.md",
  "docs/ARCHITECTURE.md",
  "docs/architecture.md",
  "DESIGN.md",
  "docs/DESIGN.md",
  "docs/design.md",
];

const README_CANDIDATES = ["README.md", "readme.md", "README.txt"];

const MAX_ARCHITECTURE_CHARS = 6000;
const MAX_README_CHARS = 1500;

export interface ScannedProjectMetadata {
  rootPath: string;
  topLevelEntries: string[];
  stack: string[];
  architecture: string;
  architectureSource: string | null;
  readmeExcerpt: string;
  commitSha: string | null;
}

function readTruncated(filePath: string, maxChars: number): string | null {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const raw = fs.readFileSync(filePath, "utf-8").replace(/\r\n/g, "\n").trim();
    if (!raw) return null;
    if (raw.length <= maxChars) return raw;
    return `${raw.slice(0, maxChars).trimEnd()}\n\n... (truncated at ${maxChars} chars)`;
  } catch {
    return null;
  }
}

function detectStack(rootPath: string): string[] {
  const stack = new Set<string>();
  const exists = (rel: string) => fs.existsSync(path.join(rootPath, rel));

  if (exists("package.json")) {
    stack.add("node");
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(rootPath, "package.json"), "utf-8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      if ("typescript" in allDeps) stack.add("typescript");
      if ("react" in allDeps) stack.add("react");
      if ("next" in allDeps) stack.add("nextjs");
      if ("vue" in allDeps) stack.add("vue");
      if ("svelte" in allDeps) stack.add("svelte");
      if ("express" in allDeps) stack.add("express");
      if ("fastify" in allDeps) stack.add("fastify");
      if ("vite" in allDeps) stack.add("vite");
      if ("vitest" in allDeps) stack.add("vitest");
      if ("tailwindcss" in allDeps) stack.add("tailwindcss");
      if ("@modelcontextprotocol/sdk" in allDeps) stack.add("mcp");
    } catch {
      // ignore malformed package.json
    }
  }

  if (exists("tsconfig.json")) stack.add("typescript");
  if (exists("pyproject.toml") || exists("requirements.txt") || exists("setup.py")) {
    stack.add("python");
  }
  if (exists("Cargo.toml")) stack.add("rust");
  if (exists("go.mod")) stack.add("go");
  if (exists("pom.xml") || exists("build.gradle") || exists("build.gradle.kts")) {
    stack.add("jvm");
  }
  if (exists("Dockerfile") || exists("docker-compose.yml") || exists("compose.yaml")) {
    stack.add("docker");
  }
  if (exists("Makefile")) stack.add("make");

  return Array.from(stack).sort();
}

export function getGitHeadSha(rootPath: string | null): string | null {
  if (!rootPath) return null;
  try {
    const out = execFileSync("git", ["-C", rootPath, "rev-parse", "HEAD"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    }).trim();
    return /^[0-9a-f]{7,40}$/i.test(out) ? out : null;
  } catch {
    return null;
  }
}

export function scanProjectMetadata(rootPath: string): ScannedProjectMetadata {
  const resolved = path.resolve(rootPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Project root_path does not exist: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`Project root_path is not a directory: ${resolved}`);
  }

  const entries = fs.readdirSync(resolved, { withFileTypes: true });
  const topLevelEntries = entries
    .filter((e) => !IGNORED_DIRS.has(e.name))
    .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
    .sort();

  const stack = detectStack(resolved);

  let architecture = "";
  let architectureSource: string | null = null;
  for (const rel of ARCHITECTURE_CANDIDATES) {
    const content = readTruncated(path.join(resolved, rel), MAX_ARCHITECTURE_CHARS);
    if (content) {
      architecture = content;
      architectureSource = rel;
      break;
    }
  }

  let readmeExcerpt = "";
  for (const rel of README_CANDIDATES) {
    const content = readTruncated(path.join(resolved, rel), MAX_README_CHARS);
    if (content) {
      readmeExcerpt = content;
      break;
    }
  }

  const commitSha = getGitHeadSha(resolved);

  return {
    rootPath: resolved,
    topLevelEntries,
    stack,
    architecture,
    architectureSource,
    readmeExcerpt,
    commitSha,
  };
}
