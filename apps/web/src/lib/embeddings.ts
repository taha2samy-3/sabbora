// Lightweight Smart Connections embeddings: optional OpenAI/Ollama API + deterministic local fallback.
import { createHash } from "node:crypto";
import { normalizeSearchText } from "./doc-core.ts";

const LOCAL_DIMS = 64;

/** Deterministic normalized token + bigram hashed embedding (works offline / without pgvector). */
export function localEmbed(text: string, dims = LOCAL_DIMS): number[] {
  const norm = normalizeSearchText(text);
  const vec = new Float64Array(dims);
  const tokens = norm.split(/[^a-z0-9\u0600-\u06ff]+/).filter((t) => t.length >= 2);
  if (!tokens.length) return Array.from(vec);

  const add = (feature: string, weight: number) => {
    let h = 2166136261;
    for (let i = 0; i < feature.length; i++) {
      h ^= feature.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = (h >>> 0) % dims;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * weight;
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as string;
    add(`w:${t}`, 1);
    const next = tokens[i + 1];
    if (next) add(`b:${t}_${next}`, 0.5);
  }

  let mag = 0;
  for (let i = 0; i < dims; i++) mag += (vec[i] ?? 0) ** 2;
  mag = Math.sqrt(mag) || 1;
  return Array.from(vec, (v) => Number((v / mag).toFixed(5)));
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (!len) return 0;
  let dot = 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    ma += va * va;
    mb += vb * vb;
  }
  const denom = Math.sqrt(ma) * Math.sqrt(mb);
  return denom === 0 ? 0 : dot / denom;
}

export function contentHashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** Use external OpenAI-compatible embeddings when configured; otherwise deterministic local fallback. */
export async function computeEmbedding(
  text: string,
  opts?: { apiUrl?: string; apiKey?: string; model?: string },
): Promise<{ model: string; vector: number[] }> {
  const apiUrl = opts?.apiUrl?.trim();
  const model = opts?.model?.trim() || "nomic-embed-text";
  if (apiUrl) {
    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(opts?.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}),
        },
        body: JSON.stringify({ model, input: text.slice(0, 8000) }),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          data?: { embedding?: number[] }[];
          embedding?: number[];
        };
        const vec = data.data?.[0]?.embedding ?? data.embedding;
        if (Array.isArray(vec) && vec.length > 0) return { model, vector: vec };
      }
    } catch {
      // fall through to local deterministic embedding
    }
  }
  return { model: "local-hash-v1", vector: localEmbed(text) };
}
