import { logger } from "../logger.js";

export interface EmbeddingClient {
  enabled: boolean;
  model: string;
  embed(text: string): Promise<Float32Array | null>;
}

export function float32ToBuffer(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer.slice(vec.byteOffset, vec.byteOffset + vec.byteLength));
}

export function bufferToFloat32(buf: Uint8Array | ArrayBuffer): Float32Array {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Float32Array(copy.buffer);
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function createOllamaEmbeddingClient(
  ollamaUrl: string | null,
  model: string
): EmbeddingClient {
  const baseUrl = ollamaUrl?.trim().replace(/\/+$/, "") || "";
  const enabled = baseUrl.length > 0;

  return {
    enabled,
    model,
    async embed(text: string): Promise<Float32Array | null> {
      if (!enabled || !text.trim()) return null;
      try {
        const res = await fetch(`${baseUrl}/api/embed`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model, input: text.slice(0, 8000) }),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
          logger.debug({ status: res.status, model }, "Ollama embedding request returned non-OK status");
          return null;
        }
        const data = (await res.json()) as { embeddings?: number[][] };
        const first = data.embeddings?.[0];
        if (!Array.isArray(first) || first.length === 0) return null;
        return Float32Array.from(first);
      } catch (err) {
        logger.debug({ err, model }, "Ollama unavailable; falling back to FTS5 search");
        return null;
      }
    },
  };
}
