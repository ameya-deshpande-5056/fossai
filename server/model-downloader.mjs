import { createWriteStream, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { Readable } from 'node:stream';

const MODELS_ROOT = join(homedir(), '.local', 'share', 'fossai', 'models');

export const WEIGHT_CATALOG = [
  {
    id: 'whisper-tiny',
    name: 'Whisper Tiny (ggml)',
    kind: 'whisper',
    filename: 'ggml-tiny.bin',
    sizeHint: '75 MB',
    license: 'MIT',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin',
    autoDownload: true,
    description: 'Fast offline speech-to-text model (OpenAI Whisper via whisper.cpp).',
  },
  {
    id: 'whisper-base',
    name: 'Whisper Base (ggml)',
    kind: 'whisper',
    filename: 'ggml-base.bin',
    sizeHint: '142 MB',
    license: 'MIT',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    autoDownload: true,
    description: 'Balanced accuracy offline speech-to-text model.',
  },
  {
    id: 'nemotron-3-diarization',
    name: 'Nemotron 3 Diarization',
    kind: 'diarization',
    filename: 'nemotron-3-diarization.gguf',
    sizeHint: 'HuggingFace',
    license: 'OpenMDW 1.1',
    url: 'https://huggingface.co/nvidia/Nemotron-3-Diarization',
    autoDownload: false,
    description: 'Speaker diarization weights (requires accepting model terms on HuggingFace).',
  },
  {
    id: 'flux-schnell',
    name: 'FLUX.1-schnell (GGUF)',
    kind: 'image',
    filename: 'flux1-schnell-q4_0.gguf',
    sizeHint: 'HuggingFace',
    license: 'Apache 2.0',
    url: 'https://huggingface.co/city96/FLUX.1-schnell-gguf',
    autoDownload: false,
    description: 'Local image generation weights for ComfyUI / stable-diffusion.cpp.',
  },
  {
    id: 'lfm3-omni-2b-q4km',
    name: 'LFM3-Omni-2B-Uncensored (Q4_K_M)',
    kind: 'llm',
    filename: 'LFM3-Omni-2B-Uncensored.Q4_K_M.gguf',
    sizeHint: '1.1 GB',
    license: 'Liquid AI / HF',
    url: 'https://huggingface.co/mradermacher/LFM3-Omni-2B-Uncensored-GGUF/resolve/main/LFM3-Omni-2B-Uncensored.Q4_K_M.gguf',
    autoDownload: true,
    description: 'LFM3-Omni-2B Uncensored Q4_K_M GGUF (pairs with mmproj-Q8_0 below).',
  },
  {
    id: 'lfm3-omni-2b-mmproj-q8',
    name: 'LFM3-Omni-2B-Uncensored mmproj (Q8_0)',
    kind: 'llm',
    filename: 'LFM3-Omni-2B-Uncensored.mmproj-Q8_0.gguf',
    sizeHint: 'mmproj',
    license: 'Liquid AI / HF',
    url: 'https://huggingface.co/mradermacher/LFM3-Omni-2B-Uncensored-GGUF/resolve/main/LFM3-Omni-2B-Uncensored.mmproj-Q8_0.gguf',
    autoDownload: true,
    description: 'Companion multimodal projector auto-detected by fossai local-engine.',
  },
];

const activeDownloads = new Map();

export function getWeightPath(kind, filename) {
  const dir = join(MODELS_ROOT, kind.replace(/[^a-z0-9_-]/gi, ''));
  mkdirSync(dir, { recursive: true });
  return join(dir, filename.replace(/[^a-zA-Z0-9._-]/g, '_'));
}

export function listWeightCatalog() {
  return WEIGHT_CATALOG.map((item) => {
    const dest = getWeightPath(item.kind, item.filename);
    const installed = existsSync(dest);
    const bytes = installed ? statSync(dest).size : 0;
    const progress = activeDownloads.get(item.id) || null;
    return { ...item, path: dest, installed, sizeBytes: bytes, progress };
  });
}

export async function downloadWeight(id, onProgress) {
  const item = WEIGHT_CATALOG.find((x) => x.id === id);
  if (!item) return { ok: false, error: `Unknown weight ID: ${id}` };
  if (!item.autoDownload) {
    return { ok: false, error: `Manual download required (license/repo page): ${item.url}` };
  }
  const dest = getWeightPath(item.kind, item.filename);
  const tmp = `${dest}.part`;

  const res = await fetch(item.url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    return { ok: false, error: `HTTP ${res.status} downloading ${item.name}` };
  }
  const total = Number(res.headers.get('content-length') || 0);
  let downloaded = 0;
  const ws = createWriteStream(tmp);
  const reader = res.body.getReader();

  activeDownloads.set(id, { status: 'downloading', downloaded: 0, total, pct: 0 });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      ws.write(value);
      downloaded += value.byteLength;
      const pct = total > 0 ? Math.round((downloaded / total) * 100) : 0;
      const prog = { status: 'downloading', downloaded, total, pct };
      activeDownloads.set(id, prog);
      onProgress?.(prog);
    }
    await new Promise((resolve, reject) => {
      ws.end((err) => (err ? reject(err) : resolve()));
    });
    // Atomic rename into place
    const { renameSync } = await import('node:fs');
    renameSync(tmp, dest);
    activeDownloads.delete(id);
    onProgress?.({ status: 'done', downloaded, total: downloaded, pct: 100, path: dest });
    return { ok: true, id, path: dest, sizeBytes: downloaded };
  } catch (err) {
    activeDownloads.delete(id);
    try { ws.destroy(); } catch {}
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch {}
    return { ok: false, error: String(err.message || err) };
  }
}

export function deleteWeight(kind, filename) {
  const dest = getWeightPath(kind, filename);
  if (existsSync(dest)) {
    unlinkSync(dest);
    return { ok: true, deleted: dest };
  }
  return { ok: false, error: 'File not found' };
}
