import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { applyExtendedMigrations, purgeExpiredTemporaryChats } from './db-migrations.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const DATA_DIR = join(ROOT, 'data');
mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = process.env.FOSSAI_DB_PATH || join(DATA_DIR, 'fossai.db');
export const db = new DatabaseSync(DB_PATH);

const schemaPath = join(ROOT, 'replica', 'schema.sql');
if (existsSync(schemaPath)) {
  db.exec(readFileSync(schemaPath, 'utf8'));
}
applyExtendedMigrations(db);
try { purgeExpiredTemporaryChats(db); } catch {}

// SQLite FTS5 full-text search index (mirrors Loci's FTS/search tables)
try {
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS fts_messages USING fts5(
      message_id UNINDEXED,
      conversation_id UNINDEXED,
      content,
      tokenize = 'unicode61'
    );
    CREATE TRIGGER IF NOT EXISTS trg_messages_ai AFTER INSERT ON messages BEGIN
      INSERT INTO fts_messages (message_id, conversation_id, content)
      VALUES (new.id, new.conversation_id, new.content);
    END;
    CREATE TRIGGER IF NOT EXISTS trg_messages_ad AFTER DELETE ON messages BEGIN
      DELETE FROM fts_messages WHERE message_id = old.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_messages_au AFTER UPDATE OF content ON messages BEGIN
      DELETE FROM fts_messages WHERE message_id = old.id;
      INSERT INTO fts_messages (message_id, conversation_id, content)
      VALUES (new.id, new.conversation_id, new.content);
    END;
  `);
} catch (err) {
  console.warn('[fossai db] FTS5 unavailable:', err.message);
}

export const uid = () => randomUUID();
export const now = () => Date.now();

export function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json);
  } catch {
    return fallback;
  }
}

export function setSetting(key, value) {
  const ts = now();
  db.prepare(
    'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
  ).run(key, JSON.stringify(value), ts);
  return value;
}

export function getAllSettings() {
  const rows = db.prepare('SELECT key, value_json FROM settings').all();
  const out = {};
  for (const r of rows) {
    try {
      out[r.key] = JSON.parse(r.value_json);
    } catch {
      out[r.key] = r.value_json;
    }
  }
  return out;
}

export function seedIfEmpty() {
  const seeded = db.prepare("SELECT value FROM meta WHERE key = 'seeded_v1'").get();
  if (seeded) return;

  const ts = now();
  const defaults = {
    theme: 'light',
    font: 'inter',
    reduceMotion: false,
    onboardingDone: true,
    defaultProvider: 'auto',
    defaultModel: 'auto',
    ollamaUrl: 'http://127.0.0.1:11434',
    openaiBaseUrl: 'https://api.openai.com/v1',
    openaiApiKey: '',
    anthropicApiKey: '',
    geminiApiKey: '',
    customBaseUrl: '',
    customApiKey: '',
    customModel: '',
    imageProvider: 'local-canvas',
    webSearchEnabled: true,
    memoryEnabled: true,
    streamResponses: true,
    userName: 'Explorer',
  };
  for (const [k, v] of Object.entries(defaults)) {
    setSetting(k, v);
  }

  // Skills (slash commands)
  const insertSkill = db.prepare(
    'INSERT OR IGNORE INTO skills (id, slash, name, description, prompt_template, enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
  );
  const skills = [
    ['skill-summarize', '/summarize', 'Summarize', 'Distill text or links into crisp bullets and key takeaways.', 'Summarize the following clearly with bullet points and key takeaways:\n\n{{input}}'],
    ['skill-explain', '/explain', 'Explain Simply', 'Break down a complex topic with clear analogies.', 'Explain the following simply and accurately, starting with a one-sentence overview and an analogy:\n\n{{input}}'],
    ['skill-code', '/code', 'Code Review', 'Analyze code for bugs, edge cases, and improvements.', 'Review the following code for correctness, edge cases, security, and clarity. Provide concise improved snippets:\n\n{{input}}'],
    ['skill-draft', '/draft', 'Draft Email', 'Write a polished, concise email reply.', 'Draft a clear, warm, and concise email about:\n\n{{input}}'],
    ['skill-weather', '/weather', 'Weather Check', 'Get live forecast and conditions via Open-Meteo.', 'What is the weather in {{input}}?'],
    ['skill-chess', '/chess', 'Play Chess', 'Open an interactive chess board right inside the chat.', 'Let us play chess!'],
    ['skill-slides', '/slides', 'Outline Deck', 'Structure a crisp slide deck outline.', 'Create a 5-slide presentation outline (title, bullets, speaker notes) for:\n\n{{input}}'],
  ];
  for (const s of skills) insertSkill.run(...s, ts);

  // Local Agents
  const insertAgent = db.prepare(
    'INSERT OR IGNORE INTO agents (id, name, description, avatar_color, system_prompt, model, tools_json, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)'
  );
  insertAgent.run(
    'agent-general',
    'fossai',
    'Your private, local-first AI assistant with live tools and memory.',
    '#7F75AE',
    'You are fossai, a helpful, concise, local-first AI assistant on Linux. Use Markdown formatting cleanly and cite sources when using web tools.',
    'auto',
    JSON.stringify(['web_search', 'wikipedia', 'weather', 'crypto', 'calculator', 'chess', 'memory']),
    ts
  );
  insertAgent.run(
    'agent-researcher',
    'Researcher',
    'Deep synthesis, web search, citations, and structured briefs.',
    '#4F74C8',
    'You are a thorough research analyst. Always separate facts from assumptions, use bullet points and tables, and cite every source clearly.',
    'auto',
    JSON.stringify(['web_search', 'wikipedia', 'web_fetch']),
    ts
  );
  insertAgent.run(
    'agent-coder',
    'Systems Engineer',
    'Linux, Rust, TypeScript, debugging, and clean architecture.',
    '#3FA36B',
    'You are a pragmatic senior Linux & systems engineer. Write clean, idiomatic code, spot subtle bugs, and keep explanations crisp.',
    'auto',
    JSON.stringify(['calculator', 'web_fetch']),
    ts
  );
  insertAgent.run(
    'agent-writer',
    'Editorial Writer',
    'Crisp prose, emails, essays, and thoughtful rewrites.',
    '#D98A3D',
    'You are an exacting editor. Prefer concrete nouns, active verbs, and calm clarity over filler.',
    'auto',
    JSON.stringify(['memory']),
    ts
  );

  // MCP Server presets discovered from Loci
  const insertMcp = db.prepare(
    'INSERT OR IGNORE INTO mcp_servers (id, name, url, transport, enabled, status, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insertMcp.run('mcp-todoist', 'Todoist', 'https://ai.todoist.net/mcp', 'http', 0, 'disconnected', 'Manage tasks, projects, and due dates.', ts);
  insertMcp.run('mcp-github', 'GitHub', 'https://api.githubcopilot.com/mcp/', 'http', 0, 'disconnected', 'Inspect repositories, issues, and pull requests.', ts);
  insertMcp.run('mcp-cloudflare', 'Cloudflare', 'https://bindings.mcp.cloudflare.com/mcp', 'http', 0, 'disconnected', 'Inspect Workers, KV, D1, and deployments.', ts);

  // Memories
  const insertMem = db.prepare(
    'INSERT OR IGNORE INTO memories (id, content, scope, category, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  insertMem.run('mem-1', 'Running fossai on Linux with local SQLite persistence.', 'global', 'system', 1, ts, ts);
  insertMem.run('mem-2', 'Prefers concise, well-structured Markdown answers with clear code examples.', 'global', 'preference', 0, ts, ts);

  // Mail account + sample messages
  db.prepare(
    'INSERT OR IGNORE INTO mail_accounts (id, name, email, provider, imap_host, smtp_host, connected, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)'
  ).run('mail-local', 'Local Mailbox', 'you@fossai.local', 'local', '', '', ts);

  const insertMail = db.prepare(
    'INSERT OR IGNORE INTO mail_messages (id, account_id, folder, sender_name, sender_email, recipient, subject, snippet, body, is_read, is_starred, labels_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insertMail.run(
    'mail-1', 'mail-local', 'inbox', 'fossai Team', 'hello@fossai.local', 'you@fossai.local',
    'Welcome to fossai on Linux',
    'Your local-first workspace is ready — chat, images, mail, recording, slides, and tools.',
    'Hi there,\n\nWelcome to fossai — a clean-room Linux recreation inspired by Loci v2.3.5.\n\nEverything is stored locally in SQLite inside your project data directory. You can:\n\n• Chat with Ollama, OpenAI, Anthropic, Gemini, or any OpenAI-compatible server\n• Use live tools (Web Search, Wikipedia, Weather, Crypto, Calculator, Chess)\n• Generate and inspect images in the Images studio\n• Record audio, transcribe speech, and build slide decks\n• Configure IMAP/SMTP mail accounts in Settings → Mail\n\nEnjoy building!\n— fossai',
    0, 1, JSON.stringify(['Welcome']), ts - 3600 * 1000
  );
  insertMail.run(
    'mail-2', 'mail-local', 'inbox', 'Release Notes', 'notes@fossai.local', 'you@fossai.local',
    'Design System & Motion Parity v1.0',
    'Warm paper light theme, obsidian dark theme, 12-dot orbital thinking glyph, and 5 fonts.',
    'Summary of visual & interaction parity:\n\n• Light Palette: #DCDBD5 / #ECEBE7 / #F5F4F1 / #252935 / #7F75AE\n• Dark Palette: #0D0E11 / #17181D / #212329 / #F1ECE1 / #A79FD0\n• Typography: Inter, Figtree, Literata, Young Serif, OpenDyslexic, JetBrains Mono\n• Animations: 12-dot 3D orbital thinking formation, 4-spot voice orb, spring controls, reduced-motion support.',
    1, 0, JSON.stringify(['Design']), ts - 7200 * 1000
  );
  insertMail.run(
    'mail-3', 'mail-local', 'drafts', 'You', 'you@fossai.local', 'team@example.com',
    'Project kickoff agenda',
    'Quick draft for next week’s planning meeting...',
    'Hi team,\n\nHere is a quick agenda for our kickoff:\n1. Goals & scope\n2. Architecture milestones\n3. Open questions\n\nBest,',
    1, 0, JSON.stringify(['Draft']), ts - 1800 * 1000
  );

  // Starter slide deck
  db.prepare(
    'INSERT OR IGNORE INTO slide_decks (id, title, theme, slides_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    'deck-1',
    'Introducing fossai',
    'warm-paper',
    JSON.stringify([
      {
        id: 's1',
        title: 'fossai for Linux',
        subtitle: 'A calm, local-first AI workspace built from the ground up.',
        bullets: ['Private SQLite storage on your machine', 'Live tools: Search, Weather, Wiki, Crypto, Chess', 'Connect Ollama, OpenAI, Anthropic, or Gemini'],
        notes: 'Opening slide introducing fossai goals and local-first philosophy.',
      },
      {
        id: 's2',
        title: 'Designed for Focus',
        subtitle: 'Warm paper light mode & obsidian dark mode.',
        bullets: ['Five curated typefaces including OpenDyslexic', 'Fluid micro-interactions with reduced-motion support', 'Keyboard-first with Ctrl+K command palette'],
        notes: 'Highlight the typography and motion system.',
      },
      {
        id: 's3',
        title: 'One Workspace, Every Modality',
        subtitle: 'Chat, Images, Mail, Recording, Slides, and Browser.',
        bullets: ['Streaming Markdown, code blocks, tables & checklists', 'Floating dictation orb with live waveform', 'Portable HTML slide export & JSON backup'],
        notes: 'Walk through each studio scene.',
      },
    ]),
    ts, ts
  );

  db.prepare("INSERT INTO meta (key, value, updated_at) VALUES ('seeded_v1', '1', ?)").run(ts);
}
