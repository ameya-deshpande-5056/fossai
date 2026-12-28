import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync, unlinkSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const execFileAsync = promisify(execFile);

function stripXml(xml) {
  return xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/row>/g, '\n')
    .replace(/<\/t>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function parseDocumentBuffer(filename, mimeType, buffer) {
  const lower = filename.toLowerCase();

  // PDF via pdftotext (poppler)
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
    const dir = mkdtempSync(join(tmpdir(), 'fossai-pdf-'));
    const file = join(dir, 'doc.pdf');
    try {
      writeFileSync(file, buffer);
      const { stdout } = await execFileAsync('pdftotext', ['-layout', file, '-'], { maxBuffer: 8 * 1024 * 1024, timeout: 10000 });
      return { ok: true, parser: 'pdftotext', text: stdout.trim().slice(0, 40000) };
    } catch (err) {
      return { ok: false, parser: 'pdftotext', error: err.message, text: '' };
    } finally {
      try { unlinkSync(file); } catch {}
    }
  }

  // DOCX / ODT / XLSX via unzip + XML text extraction
  if (lower.endsWith('.docx') || lower.endsWith('.xlsx') || lower.endsWith('.odt')) {
    const dir = mkdtempSync(join(tmpdir(), 'fossai-zip-'));
    const file = join(dir, 'doc.zip');
    try {
      writeFileSync(file, buffer);
      const target = lower.endsWith('.docx')
        ? 'word/document.xml'
        : lower.endsWith('.odt')
        ? 'content.xml'
        : 'xl/sharedStrings.xml';
      const { stdout } = await execFileAsync('unzip', ['-p', file, target], { maxBuffer: 8 * 1024 * 1024, timeout: 8000 });
      return { ok: true, parser: `unzip:${target}`, text: stripXml(stdout).slice(0, 40000) };
    } catch (err) {
      return { ok: false, parser: 'unzip', error: err.message, text: '' };
    } finally {
      try { unlinkSync(file); } catch {}
    }
  }

  // EML / Plain text / Markdown / JSON / CSV / Code
  const text = buffer.toString('utf8');
  return { ok: true, parser: 'utf8', text: text.slice(0, 40000) };
}
