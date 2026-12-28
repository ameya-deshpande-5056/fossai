// Local deterministic vector embeddings & cosine similarity (zero external deps)
// Uses 256-dim hashed character-trigram + word-token projections (L2-normalized).

const DIM = 256;

function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function embedText(text) {
  const vec = new Float32Array(DIM);
  const clean = String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const tokens = clean.split(/\s+/).filter((t) => t.length >= 2);
  for (const tok of tokens) {
    const idx = hashStr(tok) % DIM;
    vec[idx] += 2.0;
    for (let i = 0; i <= tok.length - 3; i++) {
      const tri = tok.slice(i, i + 3);
      vec[hashStr(tri) % DIM] += 0.5;
    }
  }
  let norm = 0;
  for (let i = 0; i < DIM; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  const out = new Array(DIM);
  for (let i = 0; i < DIM; i++) out[i] = Number((vec[i] / norm).toFixed(5));
  return out;
}

export function cosineSim(a, b) {
  let dot = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) dot += a[i] * b[i];
  return dot;
}

export function rankBySimilarity(query, items, textFn, limit = 8) {
  const qv = embedText(query);
  return items
    .map((item) => {
      const score = cosineSim(qv, item._vec || embedText(textFn(item)));
      return { ...item, _score: Number(score.toFixed(4)) };
    })
    .sort((a, b) => b._score - a._score)
    .slice(0, limit);
}
