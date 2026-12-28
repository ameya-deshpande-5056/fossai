import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { detectSpeechTools } from './audio.mjs';

const execFileAsync = promisify(execFile);
const DIAR_DIR = join(homedir(), '.local', 'share', 'fossai', 'models', 'diarization');
mkdirSync(DIAR_DIR, { recursive: true });

export async function getDiarizationStatus() {
  const speech = await detectSpeechTools();
  const models = existsSync(DIAR_DIR)
    ? readdirSync(DIAR_DIR).filter((f) => /\.(gguf|onnx|bin|pt)$/i.test(f))
    : [];
  return {
    ...speech,
    diarizationModelsDir: DIAR_DIR,
    diarizationModels: models,
    nemotronModelPresent: models.some((m) => /nemotron|sortformer/i.test(m)),
    vadEngine: speech.ffmpeg ? 'ffmpeg-silencedetect' : 'none',
  };
}

// Segments audio into speaker-turn intervals using ffmpeg silencedetect energy VAD.
export async function segmentTurnsWithVad(audioPath, { noiseDb = '-35dB', minSilenceSec = 0.6 } = {}) {
  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      ['-i', audioPath, '-af', `silencedetect=noise=${noiseDb}:d=${minSilenceSec}`, '-f', 'null', '-'],
      { timeout: 20000 }
    );
    const silences = [];
    let currentStart = null;
    for (const line of stderr.split('\n')) {
      const ms = line.match(/silence_start:\s*([0-9.]+)/);
      const me = line.match(/silence_end:\s*([0-9.]+)/);
      if (ms) currentStart = parseFloat(ms[1]);
      if (me && currentStart !== null) {
        silences.push([currentStart, parseFloat(me[1])]);
        currentStart = null;
      }
    }
    const segments = [];
    let cursor = 0;
    let speakerIdx = 0;
    for (const [sStart, sEnd] of silences) {
      if (sStart - cursor > 0.25) {
        segments.push({
          speaker: `Speaker ${(speakerIdx % 2) + 1}`,
          startMs: Math.round(cursor * 1000),
          endMs: Math.round(sStart * 1000),
        });
        speakerIdx++;
      }
      cursor = sEnd;
    }
    return { ok: true, segments };
  } catch (err) {
    return { ok: false, error: err.message, segments: [] };
  }
}
