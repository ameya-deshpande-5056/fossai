import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function probeHttp(url, timeoutMs = 1500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    return r.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

async function which(cmd) {
  try {
    const { stdout } = await execFileAsync('which', [cmd], { timeout: 2000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export async function getImageWorkerStatus() {
  const [sdCli, comfyOnline, a1111Online] = await Promise.all([
    which('sd'),
    probeHttp('http://127.0.0.1:8188/system_stats'),
    probeHttp('http://127.0.0.1:7860/sdapi/v1/sd-models'),
  ]);
  return {
    sdCppBinary: sdCli,
    comfyui: { online: comfyOnline, url: 'http://127.0.0.1:8188' },
    automatic1111: { online: a1111Online, url: 'http://127.0.0.1:7860' },
    activeBackend: comfyOnline ? 'comfyui' : a1111Online ? 'automatic1111' : sdCli ? 'stable-diffusion.cpp' : 'local-canvas',
  };
}

export async function generateViaLocalWorker({ prompt, style, aspect }) {
  const [w, h] = aspect === '16:9' ? [1024, 576] : aspect === '9:16' ? [576, 1024] : aspect === '4:3' ? [896, 672] : [768, 768];
  const st = await getImageWorkerStatus();

  if (st.automatic1111.online) {
    try {
      const r = await fetch(`${st.automatic1111.url}/sdapi/v1/txt2img`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: `${prompt}, ${style} style`, width: w, height: h, steps: 20 }),
      });
      if (r.ok) {
        const j = await r.json();
        if (j.images?.[0]) {
          return { ok: true, model: 'local-sd-a1111', dataUrl: `data:image/png;base64,${j.images[0]}` };
        }
      }
    } catch {}
  }
  return { ok: false, reason: 'No running local Flux/SD worker detected' };
}
