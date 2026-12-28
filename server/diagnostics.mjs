import os from 'node:os';
import { existsSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectSpeechTools } from './audio.mjs';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

async function hasCmd(cmd) {
  try {
    const { stdout } = await execFileAsync('which', [cmd], { timeout: 2000 });
    return Boolean(stdout.trim());
  } catch {
    return false;
  }
}

export function getLanIp() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal) return info.address;
    }
  }
  return '127.0.0.1';
}

export async function gatherDiagnostics(db, port = 4319) {
  const dbPath = process.env.FOSSAI_DB_PATH || join(ROOT, 'data', 'fossai.db');
  const dbBytes = existsSync(dbPath) ? statSync(dbPath).size : 0;
  const nativeBin = join(ROOT, 'fossai-desktop');
  const [pdftotext, unzip, speech] = await Promise.all([
    hasCmd('pdftotext'),
    hasCmd('unzip'),
    detectSpeechTools(),
  ]);

  let ftsCount = 0;
  try {
    ftsCount = db.prepare('SELECT COUNT(*) AS c FROM fts_messages').get().c;
  } catch {}

  return {
    os: `${os.platform()} ${os.release()} (${os.arch()})`,
    node: process.version,
    port,
    lanIp: getLanIp(),
    dbPath,
    dbBytes,
    ftsIndexedMessages: ftsCount,
    nativeBinary: existsSync(nativeBin),
    tools: {
      pdftotext,
      unzip,
      ffmpeg: speech.ffmpeg,
      whisper: speech.whisper || speech.whisperCli,
    },
    counts: {
      conversations: db.prepare('SELECT COUNT(*) AS c FROM conversations').get().c,
      messages: db.prepare('SELECT COUNT(*) AS c FROM messages').get().c,
      memories: db.prepare('SELECT COUNT(*) AS c FROM memories').get().c,
      skills: db.prepare('SELECT COUNT(*) AS c FROM skills').get().c,
      agents: db.prepare('SELECT COUNT(*) AS c FROM agents').get().c,
      mcpServers: db.prepare('SELECT COUNT(*) AS c FROM mcp_servers').get().c,
      mail: db.prepare('SELECT COUNT(*) AS c FROM mail_messages').get().c,
      images: db.prepare('SELECT COUNT(*) AS c FROM images').get().c,
      recordings: db.prepare('SELECT COUNT(*) AS c FROM recordings').get().c,
      slideDecks: db.prepare('SELECT COUNT(*) AS c FROM slide_decks').get().c,
    },
  };
}
