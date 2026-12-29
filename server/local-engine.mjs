import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseGgufFile } from './gguf.mjs';
import { inferDaemon } from './infer-daemon.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const NATIVE_INFER = join(__dirname, '..', 'fossai-infer');

const execFileAsync = promisify(execFile);

const MODELS_DIR = join(homedir(), '.local', 'share', 'fossai', 'models');
mkdirSync(MODELS_DIR, { recursive: true });

let activeChild = null;
let activeModel = null;
let activePort = 4320;

async function which(cmd) {
  try {
    const { stdout } = await execFileAsync('which', [cmd], { timeout: 2000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export async function getEngineStatus() {
  const [llamaServer, llamaCli, nvidia, vulkan] = await Promise.all([
    which('llama-server'),
    which('llama-cli'),
    which('nvidia-smi'),
    which('vulkaninfo'),
  ]);
  const hasNativeInfer = existsSync(NATIVE_INFER);
  return {
    backend: hasNativeInfer ? 'fossai-infer' : llamaServer ? 'llama-server' : llamaCli ? 'llama-cli' : 'none',
    nativeInferPath: hasNativeInfer ? NATIVE_INFER : null,
    llamaServerPath: llamaServer,
    llamaCliPath: llamaCli,
    gpu: {
      cuda: Boolean(nvidia),
      vulkan: Boolean(vulkan),
    },
    modelsDir: MODELS_DIR,
    running: Boolean((activeChild && activeChild.exitCode === null) || (hasNativeInfer && activeModel)),
    activeModel,
    activePort: activeChild ? activePort : null,
    activeUrl: activeChild ? `http://127.0.0.1:${activePort}/v1` : null,
  };
}

function scanDir(dir, depth = 0, out = []) {
  if (depth > 3 || !existsSync(dir)) return out;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) scanDir(full, depth + 1, out);
      else if (entry.name.toLowerCase().endsWith('.gguf')) out.push(full);
    }
  } catch {}
  return out;
}

export function discoverGgufModels(extraDirs = [], extraPaths = []) {
  const roots = [
    MODELS_DIR,
    join(homedir(), '.cache', 'lm-studio', 'models'),
    join(homedir(), '.local', 'share', 'nomic.ai', 'GPT4All'),
    ...extraDirs,
  ];
  const explicit = [
    ...(activeModel ? [activeModel] : []),
    ...extraPaths,
  ].filter((p) => typeof p === 'string' && p.toLowerCase().endsWith('.gguf') && existsSync(p));
  const files = [...new Set([...explicit, ...roots.flatMap((d) => scanDir(d))])];
  return files.map((file) => {
    try {
      return { ok: true, ...parseGgufFile(file) };
    } catch (err) {
      return { ok: false, path: file, name: file.split('/').pop(), error: err.message };
    }
  });
}

export async function startLocalGgufServer(modelPath, { port = 4320, ctxSize = 4096, gpuLayers = 99, mmprojPath = null } = {}) {
  const status = await getEngineStatus();
  if (!existsSync(modelPath)) {
    return { ok: false, error: `Model file not found: ${modelPath}` };
  }
  stopLocalGgufServer();

  // If llama-server is not installed, activate our built-in native fossai-infer engine directly
  if (!status.llamaServerPath) {
    if (status.nativeInferPath) {
      activeModel = modelPath;
      activePort = null;
      return {
        ok: true,
        backend: 'fossai-infer',
        model: modelPath,
        note: 'Activated built-in native fossai-infer engine (CPU/OpenMP, no Ollama or llama-server required).',
      };
    }
    return {
      ok: false,
      error: 'Neither fossai-infer nor llama-server found.',
    };
  }

  // Auto-detect matching mmproj projector in the same directory if not explicitly supplied
  let resolvedMmproj = mmprojPath;
  if (!resolvedMmproj) {
    const dir = dirname(modelPath);
    try {
      const hit = readdirSync(dir).find((f) => /mmproj.*\.gguf$/i.test(f));
      if (hit) resolvedMmproj = join(dir, hit);
    } catch {}
  }

  activePort = port;
  activeModel = modelPath;
  const args = ['-m', modelPath, '--host', '127.0.0.1', '--port', String(port), '-c', String(ctxSize), '-ngl', String(gpuLayers)];
  if (resolvedMmproj && existsSync(resolvedMmproj)) {
    args.push('--mmproj', resolvedMmproj);
  }
  activeChild = spawn(status.llamaServerPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  activeChild.on('exit', () => {
    activeChild = null;
    activeModel = null;
  });

  // Brief wait for readiness
  for (let i = 0; i < 20; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      if (r.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  return { ok: true, model: modelPath, port, url: `http://127.0.0.1:${port}/v1` };
}

export function stopLocalGgufServer() {
  if (activeChild) {
    try { activeChild.kill('SIGTERM'); } catch {}
    activeChild = null;
    activeModel = null;
    return { ok: true, stopped: true };
  }
  return { ok: true, stopped: false };
}
