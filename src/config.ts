import os from "node:os";
import path from "node:path";
import { z } from "zod";

const LOG_LEVELS = ["trace", "debug", "info", "warn", "error", "fatal", "silent"] as const;

const envSchema = z.object({
  MEMORIA_DB_PATH: z.string().optional(),
  MEMORIA_EXPORT_DIR: z.string().optional(),
  MEMORIA_HOST: z.string().default("127.0.0.1"),
  MEMORIA_PORT: z.coerce.number().int().min(1).max(65535).default(8185),
  MEMORIA_API_KEY: z.string().optional(),
  MEMORIA_READ_ONLY: z.string().optional(),
  MEMORIA_OLLAMA_URL: z.string().optional(),
  MEMORIA_EMBED_MODEL: z.string().default("nomic-embed-text"),
  MEMORIA_LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
});

export interface MemoriaConfig {
  dbPath: string;
  exportDir: string;
  host: string;
  port: number;
  apiKey: string | null;
  readOnly: boolean;
  ollamaUrl: string | null;
  embedModel: string;
  logLevel: (typeof LOG_LEVELS)[number];
}

function parseBool(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "1" || normalized === "yes";
}

function normalizeOptionalUrl(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const parsed = new URL(trimmed);
  return parsed.toString().replace(/\/+$/, "");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): MemoriaConfig {
  const parsed = envSchema.parse(env);
  const homeDir = path.join(os.homedir(), ".memoria");
  const dbPath = parsed.MEMORIA_DB_PATH?.trim() || path.join(homeDir, "memoria.db");
  const exportDir = parsed.MEMORIA_EXPORT_DIR?.trim() || path.join(homeDir, "exports");
  const apiKey = parsed.MEMORIA_API_KEY?.trim() || null;

  return {
    dbPath,
    exportDir,
    host: parsed.MEMORIA_HOST.trim() || "127.0.0.1",
    port: parsed.MEMORIA_PORT,
    apiKey,
    readOnly: parseBool(parsed.MEMORIA_READ_ONLY),
    ollamaUrl: normalizeOptionalUrl(parsed.MEMORIA_OLLAMA_URL),
    embedModel: parsed.MEMORIA_EMBED_MODEL.trim() || "nomic-embed-text",
    logLevel: parsed.MEMORIA_LOG_LEVEL,
  };
}

export const config: MemoriaConfig = loadConfig();
