import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync, readFileSync, unlinkSync, mkdtempSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const execFileAsync = promisify(execFile);

async function which(cmd) {
  try {
    const { stdout } = await execFileAsync('which', [cmd], { timeout: 2000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export async function detectSpeechTools() {
  const [ffmpeg, whisperCli, whisperPy] = await Promise.all([
    which('ffmpeg'),
    which('whisper-cli'),
    which('whisper'),
  ]);
  return {
    ffmpeg: Boolean(ffmpeg),
    ffmpegPath: ffmpeg,
    whisperCli: Boolean(whisperCli),
    whisperCliPath: whisperCli,
    whisper: Boolean(whisperPy),
    whisperPath: whisperPy,
    offlineReady: Boolean(whisperCli || whisperPy),
  };
}

export async function transcribeAudioBuffer(filename, buffer) {
  const started = Date.now();
  const tools = await detectSpeechTools();
  const dir = mkdtempSync(join(tmpdir(), 'fossai-audio-'));
  const inFile = join(dir, filename.replace(/[^a-zA-Z0-9._-]/g, '_') || 'input.webm');
  const wavFile = join(dir, 'audio16k.wav');
  try {
    writeFileSync(inFile, buffer);

    if (tools.ffmpeg) {
      await execFileAsync('ffmpeg', ['-y', '-i', inFile, '-ar', '16000', '-ac', '1', wavFile], { timeout: 20000 });
    }
    const target = existsSync(wavFile) ? wavFile : inFile;

    if (tools.whisper) {
      const { stdout } = await execFileAsync('whisper', [target, '--model', 'tiny', '--output_format', 'txt', '--output_dir', dir], { timeout: 60000 });
      const txtPath = target.replace(/\.[^.]+$/, '.txt');
      const transcript = existsSync(txtPath) ? readFileSync(txtPath, 'utf8').trim() : stdout.trim();
      return { ok: true, engine: 'whisper', transcript, durationMs: Date.now() - started };
    }

    return {
      ok: false,
      engine: tools.ffmpeg ? 'ffmpeg-only' : 'none',
      message: tools.ffmpeg
        ? 'Audio normalized to 16 kHz mono WAV via ffmpeg. Install whisper or whisper-cli for offline transcription (browser Web Speech API works live in Recording).'
        : 'Neither ffmpeg nor whisper is installed.',
      transcript: '',
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return { ok: false, engine: 'error', error: err.message, transcript: '', durationMs: Date.now() - started };
  } finally {
    for (const f of [inFile, wavFile]) {
      try { if (existsSync(f)) unlinkSync(f); } catch {}
    }
  }
}
