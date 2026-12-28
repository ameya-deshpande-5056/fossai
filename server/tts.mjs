import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { getAllSettings } from './db.mjs';

const execFileAsync = promisify(execFile);
const VOICES_DIR = join(homedir(), '.local', 'share', 'fossai', 'models', 'voices');
mkdirSync(VOICES_DIR, { recursive: true });

async function which(cmd) {
  try {
    const { stdout } = await execFileAsync('which', [cmd], { timeout: 2000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export async function getTtsStatus() {
  const [piper, espeakNg, espeak, spdSay] = await Promise.all([
    which('piper'),
    which('espeak-ng'),
    which('espeak'),
    which('spd-say'),
  ]);
  const settings = getAllSettings();
  const customVoices = existsSync(VOICES_DIR)
    ? readdirSync(VOICES_DIR).filter((f) => /\.(onnx|wav|bin)$/i.test(f))
    : [];
  return {
    engines: {
      piper: Boolean(piper),
      espeakNg: Boolean(espeakNg),
      espeak: Boolean(espeak),
      spdSay: Boolean(spdSay),
      openai: Boolean(settings.openaiApiKey),
    },
    activeEngine: settings.openaiApiKey ? 'openai' : piper ? 'piper' : espeakNg ? 'espeak-ng' : espeak ? 'espeak' : spdSay ? 'spd-say' : 'browser',
    voicesDir: VOICES_DIR,
    customVoices,
  };
}

export async function synthesizeSpeech(text, { voice = 'alloy', provider = 'auto' } = {}) {
  const clean = String(text || '').trim().slice(0, 4000);
  if (!clean) return { ok: false, error: 'Empty text' };

  const settings = getAllSettings();
  const st = await getTtsStatus();

  // 1. OpenAI TTS (real MP3)
  if ((provider === 'openai' || (provider === 'auto' && settings.openaiApiKey)) && settings.openaiApiKey) {
    try {
      const r = await fetch(`${(settings.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '')}/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.openaiApiKey}` },
        body: JSON.stringify({ model: 'tts-1', input: clean, voice }),
      });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        return { ok: true, engine: 'openai', mime: 'audio/mpeg', dataUrl: `data:audio/mpeg;base64,${buf.toString('base64')}` };
      }
    } catch {}
  }

  // 2. espeak-ng / espeak -> WAV
  const espeakBin = st.engines.espeakNg ? 'espeak-ng' : st.engines.espeak ? 'espeak' : null;
  if (espeakBin && (provider === 'auto' || provider === espeakBin)) {
    const dir = mkdtempSync(join(tmpdir(), 'fossai-tts-'));
    const out = join(dir, 'speech.wav');
    try {
      await execFileAsync(espeakBin, ['-w', out, clean], { timeout: 15000 });
      const buf = readFileSync(out);
      return { ok: true, engine: espeakBin, mime: 'audio/wav', dataUrl: `data:audio/wav;base64,${buf.toString('base64')}` };
    } catch {} finally {
      try { if (existsSync(out)) unlinkSync(out); } catch {}
    }
  }

  // 3. Linux Speech Dispatcher (spd-say) — speaks immediately on host audio
  if (st.engines.spdSay && (provider === 'auto' || provider === 'spd-say')) {
    try {
      await execFileAsync('spd-say', [clean], { timeout: 10000 });
      return { ok: true, engine: 'spd-say', spokenOnHost: true };
    } catch (err) {
      return { ok: false, engine: 'spd-say', error: err.message };
    }
  }

  return { ok: true, engine: 'browser-fallback', useWebSpeech: true };
}
