import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync, unlinkSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const execFileAsync = promisify(execFile);

export async function hasTesseract() {
  try {
    const { stdout } = await execFileAsync('which', ['tesseract'], { timeout: 2000 });
    return Boolean(stdout.trim());
  } catch {
    return false;
  }
}

export async function runLocalOcr(filename, buffer) {
  const installed = await hasTesseract();
  if (!installed) {
    return {
      ok: false,
      engine: 'none',
      text: '',
      message: 'Local OCR requires tesseract (install via: sudo apt install tesseract-ocr).',
    };
  }
  const dir = mkdtempSync(join(tmpdir(), 'fossai-ocr-'));
  const file = join(dir, filename.replace(/[^a-zA-Z0-9._-]/g, '_') || 'image.png');
  try {
    writeFileSync(file, buffer);
    const { stdout } = await execFileAsync('tesseract', [file, 'stdout'], { timeout: 20000 });
    return { ok: true, engine: 'tesseract', text: stdout.trim() };
  } catch (err) {
    return { ok: false, engine: 'tesseract', error: err.message, text: '' };
  } finally {
    try { unlinkSync(file); } catch {}
  }
}
