import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, uid, now, getAllSettings, setSetting, seedIfEmpty } from './db.mjs';
import { detectToolsForPrompt, runDetectedTool } from './tools.mjs';
import { listOllamaModels, buildSystemPrompt, streamReply } from './providers.mjs';
import { probeMcpServer, probeStdioMcp } from './mcp.mjs';
import { parseDocumentBuffer } from './attachments.mjs';
import { embedText, rankBySimilarity } from './embeddings.mjs';
import { probeImap, probeSmtp } from './mail-probe.mjs';
import { fetchImapInbox } from './imap-client.mjs';
import { detectSpeechTools, transcribeAudioBuffer } from './audio.mjs';
import { gatherDiagnostics, getLanIp } from './diagnostics.mjs';
import { parseGgufFile } from './gguf.mjs';
import { getEngineStatus, discoverGgufModels, startLocalGgufServer, stopLocalGgufServer } from './local-engine.mjs';
import { startOAuthFlow, completeOAuthCallback, getOAuthStatus } from './oauth.mjs';
import { getDiarizationStatus } from './diarize.mjs';
import { getImageWorkerStatus, generateViaLocalWorker } from './image-worker.mjs';
import { handleSlackEvent, handleDiscordEvent, listGatewayEvents } from './bot-gateway.mjs';
import { getRelayStatus, signRelayToken, verifyRelayToken, pushRelayMessage, listRelayMessages } from './relay.mjs';
import { extractInvoiceFields } from './invoice.mjs';
import { handleExtendedRoutes } from './routes-extended.mjs';
import { hasTesseract, runLocalOcr } from './ocr.mjs';
import { listWeightCatalog, downloadWeight, deleteWeight } from './model-downloader.mjs';
import { getTtsStatus, synthesizeSpeech } from './tts.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = join(__dirname, '..', 'dist');
const PORT = Number(process.env.FOSSAI_PORT || 4319);

seedIfEmpty();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function generateArtworkSvg(prompt, style = 'Editorial', aspect = '1:1') {
  const [w, h] = aspect === '16:9' ? [1280, 720] : aspect === '9:16' ? [720, 1280] : aspect === '4:3' ? [1024, 768] : [900, 900];
  let hash = 0;
  for (let i = 0; i < prompt.length; i++) hash = (hash * 31 + prompt.charCodeAt(i)) >>> 0;
  const palettes = [
    ['#ECEBE7', '#7F75AE', '#4A2FB0', '#D27BD6', '#252935'],
    ['#17181D', '#A79FD0', '#3E63E0', '#7B4FE0', '#F1ECE1'],
    ['#F0D9B5', '#B58863', '#6E4328', '#D98A3D', '#2C2118'],
    ['#E3E2DD', '#3FA36B', '#4F74C8', '#7F75AE', '#252935'],
    ['#1F2027', '#E58C78', '#A79FD0', '#4A4468', '#F1ECE1'],
  ];
  const pal = palettes[hash % palettes.length];
  const cx1 = 20 + (hash % 60);
  const cy1 = 20 + ((hash >> 4) % 60);
  const cx2 = 25 + ((hash >> 8) % 55);
  const cy2 = 25 + ((hash >> 12) % 55);
  const safePrompt = prompt.replace(/[<>&"]/g, '').slice(0, 68);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <defs>
      <radialGradient id="g1" cx="${cx1}%" cy="${cy1}%" r="65%">
        <stop offset="0%" stop-color="${pal[1]}" stop-opacity="0.92"/>
        <stop offset="100%" stop-color="${pal[0]}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="g2" cx="${cx2}%" cy="${cy2}%" r="58%">
        <stop offset="0%" stop-color="${pal[2]}" stop-opacity="0.85"/>
        <stop offset="100%" stop-color="${pal[0]}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="g3" cx="${100 - cx1}%" cy="${100 - cy2}%" r="50%">
        <stop offset="0%" stop-color="${pal[3]}" stop-opacity="0.7"/>
        <stop offset="100%" stop-color="${pal[0]}" stop-opacity="0"/>
      </radialGradient>
      <filter id="b"><feGaussianBlur stdDeviation="42"/></filter>
    </defs>
    <rect width="100%" height="100%" fill="${pal[0]}"/>
    <g filter="url(#b)">
      <circle cx="${(w * cx1) / 100}" cy="${(h * cy1) / 100}" r="${Math.min(w, h) * 0.44}" fill="url(#g1)"/>
      <circle cx="${(w * cx2) / 100}" cy="${(h * cy2) / 100}" r="${Math.min(w, h) * 0.38}" fill="url(#g2)"/>
      <circle cx="${(w * (100 - cx1)) / 100}" cy="${(h * (100 - cy2)) / 100}" r="${Math.min(w, h) * 0.32}" fill="url(#g3)"/>
    </g>
    <circle cx="${w * 0.5}" cy="${h * 0.46}" r="${Math.min(w, h) * 0.16}" fill="none" stroke="${pal[4]}" stroke-opacity="0.22" stroke-width="1.5"/>
    <circle cx="${w * 0.5}" cy="${h * 0.46}" r="${Math.min(w, h) * 0.24}" fill="none" stroke="${pal[4]}" stroke-opacity="0.12" stroke-width="1"/>
    <rect x="${w * 0.06}" y="${h - 92}" width="${w * 0.88}" height="56" rx="14" fill="${pal[0]}" fill-opacity="0.72"/>
    <text x="${w * 0.085}" y="${h - 58}" font-family="Inter, system-ui, sans-serif" font-size="20" font-weight="500" fill="${pal[4]}">${safePrompt}</text>
    <text x="${w * 0.915}" y="${h - 58}" text-anchor="end" font-family="Inter, system-ui, sans-serif" font-size="13" fill="${pal[4]}" fill-opacity="0.65">${style} · fossai</text>
  </svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

async function handleApi(req, res, url) {
  const path = url.pathname;
  const method = req.method || 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    });
    return res.end();
  }

  // Health & Status
  if (path === '/api/health' && method === 'GET') {
    const settings = getAllSettings();
    const ollama = await listOllamaModels(settings.ollamaUrl);
    return sendJson(res, 200, {
      ok: true,
      name: 'fossai',
      version: '1.0.0',
      ollama,
      providers: {
        ollama: ollama.online,
        openai: Boolean(settings.openaiApiKey),
        anthropic: Boolean(settings.anthropicApiKey),
        gemini: Boolean(settings.geminiApiKey),
        custom: Boolean(settings.customBaseUrl),
      },
      counts: {
        conversations: db.prepare('SELECT COUNT(*) AS c FROM conversations').get().c,
        messages: db.prepare('SELECT COUNT(*) AS c FROM messages').get().c,
        memories: db.prepare('SELECT COUNT(*) AS c FROM memories').get().c,
        images: db.prepare('SELECT COUNT(*) AS c FROM images').get().c,
        mail: db.prepare('SELECT COUNT(*) AS c FROM mail_messages').get().c,
        recordings: db.prepare('SELECT COUNT(*) AS c FROM recordings').get().c,
        decks: db.prepare('SELECT COUNT(*) AS c FROM slide_decks').get().c,
      },
    });
  }

  // Settings
  if (path === '/api/settings' && method === 'GET') return sendJson(res, 200, getAllSettings());
  if (path === '/api/settings' && (method === 'PATCH' || method === 'PUT')) {
    const body = await readBody(req);
    for (const [k, v] of Object.entries(body)) setSetting(k, v);
    return sendJson(res, 200, getAllSettings());
  }

  // Conversations
  if (path === '/api/conversations' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim();
    const rows = q
      ? db.prepare('SELECT * FROM conversations WHERE title LIKE ? ORDER BY pinned DESC, updated_at DESC').all(`%${q}%`)
      : db.prepare('SELECT * FROM conversations ORDER BY pinned DESC, updated_at DESC').all();
    return sendJson(res, 200, rows);
  }
  if (path === '/api/conversations' && method === 'POST') {
    const body = await readBody(req);
    const id = uid();
    const ts = now();
    const row = {
      id,
      title: body.title || 'New chat',
      model: body.model || 'auto',
      provider: body.provider || 'auto',
      agent_id: body.agent_id || 'agent-general',
      pinned: body.pinned ? 1 : 0,
      archived: 0,
      system_prompt: body.system_prompt || null,
      activity_state: 'idle',
      created_at: ts,
      updated_at: ts,
    };
    db.prepare(
      'INSERT INTO conversations (id,title,model,provider,agent_id,pinned,archived,system_prompt,activity_state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)'
    ).run(row.id, row.title, row.model, row.provider, row.agent_id, row.pinned, row.archived, row.system_prompt, row.activity_state, row.created_at, row.updated_at);
    return sendJson(res, 201, row);
  }

  const convMatch = path.match(/^\/api\/conversations\/([^/]+)$/);
  if (convMatch) {
    const id = decodeURIComponent(convMatch[1]);
    if (method === 'GET') {
      const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
      if (!conv) return sendJson(res, 404, { error: 'Not found' });
      const messages = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC').all(id);
      for (const m of messages) {
        m.meta = m.meta_json ? JSON.parse(m.meta_json) : {};
      }
      return sendJson(res, 200, { ...conv, messages });
    }
    if (method === 'PATCH') {
      const body = await readBody(req);
      const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
      if (!conv) return sendJson(res, 404, { error: 'Not found' });
      const next = {
        title: body.title ?? conv.title,
        model: body.model ?? conv.model,
        provider: body.provider ?? conv.provider,
        agent_id: body.agent_id ?? conv.agent_id,
        pinned: body.pinned !== undefined ? (body.pinned ? 1 : 0) : conv.pinned,
        archived: body.archived !== undefined ? (body.archived ? 1 : 0) : conv.archived,
        updated_at: now(),
      };
      db.prepare('UPDATE conversations SET title=?, model=?, provider=?, agent_id=?, pinned=?, archived=?, updated_at=? WHERE id=?')
        .run(next.title, next.model, next.provider, next.agent_id, next.pinned, next.archived, next.updated_at, id);
      return sendJson(res, 200, db.prepare('SELECT * FROM conversations WHERE id = ?').get(id));
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }
  }

  // Message feedback
  const msgMatch = path.match(/^\/api\/messages\/([^/]+)$/);
  if (msgMatch && method === 'PATCH') {
    const id = decodeURIComponent(msgMatch[1]);
    const body = await readBody(req);
    if (body.feedback !== undefined) {
      db.prepare('UPDATE messages SET feedback = ? WHERE id = ?').run(body.feedback, id);
    }
    if (body.content !== undefined) {
      db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(body.content, id);
    }
    return sendJson(res, 200, db.prepare('SELECT * FROM messages WHERE id = ?').get(id));
  }

  // Streaming Chat SSE
  if (path === '/api/chat/stream' && method === 'POST') {
    const body = await readBody(req);
    const settings = getAllSettings();
    let convId = body.conversationId;
    const prompt = String(body.prompt || '').trim();
    if (!prompt) return sendJson(res, 400, { error: 'Empty prompt' });

    const ts = now();
    if (!convId || !db.prepare('SELECT id FROM conversations WHERE id = ?').get(convId)) {
      convId = uid();
      const autoTitle = prompt.replace(/\s+/g, ' ').slice(0, 48) + (prompt.length > 48 ? '…' : '');
      db.prepare(
        'INSERT INTO conversations (id,title,model,provider,agent_id,pinned,archived,system_prompt,activity_state,created_at,updated_at) VALUES (?,?,?,?,?,0,0,NULL,?,?,?)'
      ).run(convId, autoTitle, body.model || 'auto', body.provider || 'auto', body.agentId || 'agent-general', 'generating', ts, ts);
    } else {
      const existing = db.prepare('SELECT title FROM conversations WHERE id = ?').get(convId);
      const nextTitle = existing.title === 'New chat' ? prompt.replace(/\s+/g, ' ').slice(0, 48) + (prompt.length > 48 ? '…' : '') : existing.title;
      db.prepare('UPDATE conversations SET title=?, activity_state=?, updated_at=? WHERE id=?').run(nextTitle, 'generating', ts, convId);
    }

    const attachments = Array.isArray(body.attachments) ? body.attachments : [];
    const userMsgId = uid();
    db.prepare('INSERT INTO messages (id,conversation_id,role,content,model,reasoning,status,feedback,meta_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(userMsgId, convId, 'user', prompt, null, null, 'complete', null, JSON.stringify({ attachments: attachments.map((a) => ({ name: a.name, size: a.size, mime_type: a.mime_type })) }), ts);

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    const emit = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    emit('meta', { conversationId: convId, userMessageId: userMsgId });

    const abort = new AbortController();
    req.on('close', () => abort.abort());

    const webEnabled = body.webSearch !== undefined ? Boolean(body.webSearch) : Boolean(settings.webSearchEnabled);
    const detected = detectToolsForPrompt(prompt, webEnabled);
    const toolResults = [];
    for (const task of detected) {
      emit('tool_start', { name: task.type, label: task.arg ? `Running ${task.type}: ${task.arg}` : `Running ${task.type}` });
      const result = await runDetectedTool(task);
      if (result) {
        toolResults.push(result);
        emit('tool_result', result);
      }
    }

    const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(body.agentId || 'agent-general');
    const memories = settings.memoryEnabled
      ? rankBySimilarity(
          prompt,
          db.prepare('SELECT id, content, category, pinned FROM memories').all(),
          (m) => m.content,
          10
        )
      : [];
    const systemPrompt = buildSystemPrompt({
      basePrompt: agent?.system_prompt,
      memories,
      toolResults,
      attachments,
      focusMode: body.focusMode || settings.focusMode || 'general',
      reasoningLevel: body.reasoningLevel || settings.reasoningLevel || 'medium',
      responseLength: body.responseLength || settings.responseLength || 'balanced',
    });
    const history = db.prepare('SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC').all(convId).slice(-20);

    const assistantMsgId = uid();
    const genStartTs = now();
    emit('assistant_start', { messageId: assistantMsgId });
    let result = { provider: 'local-fallback', model: 'fossai-local', text: '' };
    try {
      result = await streamReply({
        settings,
        provider: body.provider,
        model: body.model,
        systemPrompt,
        messages: history,
        toolResults,
        onDelta: (delta) => emit('delta', { delta }),
        signal: abort.signal,
      });
    } catch (err) {
      if (!abort.signal.aborted) emit('error', { message: String(err.message || err) });
    }

    const finishTs = now();
    const durationMs = Math.max(1, finishTs - genStartTs);
    const promptChars = systemPrompt.length + history.reduce((acc, m) => acc + String(m.content || '').length, 0);
    const promptTokens = Math.max(1, Math.round(promptChars / 4));
    const completionTokens = Math.max(1, Math.round(String(result.text || '').length / 4));
    const tokPerSec = Number((completionTokens / (durationMs / 1000)).toFixed(1));
    const stats = { promptTokens, completionTokens, durationMs, tokPerSec };
    try {
      db.prepare('INSERT INTO usage_events (id, provider, model, prompt_tokens, completion_tokens, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(uid(), result.provider || 'local', result.model || 'fossai-local', promptTokens, completionTokens, durationMs, finishTs);
    } catch {}
    const meta = {
      provider: result.provider,
      model: result.model,
      stats,
      tools: toolResults,
      sources: toolResults.flatMap((t) => t.sources || []),
      widget: toolResults.find((t) => t.widget)?.widget || null,
    };
    db.prepare('INSERT INTO messages (id,conversation_id,role,content,model,reasoning,status,feedback,meta_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(assistantMsgId, convId, 'assistant', result.text || '*(Stopped)*', result.model, null, abort.signal.aborted ? 'stopped' : 'complete', null, JSON.stringify(meta), finishTs);
    db.prepare('UPDATE conversations SET activity_state=?, updated_at=? WHERE id=?').run('idle', finishTs, convId);

    emit('done', { messageId: assistantMsgId, model: result.model, provider: result.provider, meta });
    return res.end();
  }

  // Memories CRUD
  if (path === '/api/memories' && method === 'GET') {
    return sendJson(res, 200, db.prepare('SELECT * FROM memories ORDER BY pinned DESC, updated_at DESC').all());
  }
  if (path === '/api/memories' && method === 'POST') {
    const b = await readBody(req);
    const id = uid(), ts = now();
    db.prepare('INSERT INTO memories (id,content,scope,category,pinned,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(id, String(b.content || '').trim(), b.scope || 'global', b.category || 'fact', b.pinned ? 1 : 0, ts, ts);
    return sendJson(res, 201, db.prepare('SELECT * FROM memories WHERE id = ?').get(id));
  }
  const memMatch = path.match(/^\/api\/memories\/([^/]+)$/);
  if (memMatch && method === 'PATCH') {
    const id = decodeURIComponent(memMatch[1]);
    const b = await readBody(req);
    const m = db.prepare('SELECT * FROM memories WHERE id = ?').get(id);
    if (!m) return sendJson(res, 404, { error: 'Not found' });
    db.prepare('UPDATE memories SET content=?, scope=?, category=?, pinned=?, updated_at=? WHERE id=?')
      .run(b.content ?? m.content, b.scope ?? m.scope, b.category ?? m.category, b.pinned !== undefined ? (b.pinned ? 1 : 0) : m.pinned, now(), id);
    return sendJson(res, 200, db.prepare('SELECT * FROM memories WHERE id = ?').get(id));
  }
  if (memMatch && method === 'DELETE') {
    db.prepare('DELETE FROM memories WHERE id = ?').run(decodeURIComponent(memMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // Skills CRUD
  if (path === '/api/skills' && method === 'GET') return sendJson(res, 200, db.prepare('SELECT * FROM skills ORDER BY created_at ASC').all());
  if (path === '/api/skills' && method === 'POST') {
    const b = await readBody(req);
    const id = uid(), ts = now();
    const slash = b.slash.startsWith('/') ? b.slash : `/${b.slash}`;
    db.prepare('INSERT INTO skills (id,slash,name,description,prompt_template,enabled,created_at) VALUES (?,?,?,?,?,1,?)')
      .run(id, slash, b.name, b.description || '', b.prompt_template || '{{input}}', ts);
    return sendJson(res, 201, db.prepare('SELECT * FROM skills WHERE id = ?').get(id));
  }
  const skillMatch = path.match(/^\/api\/skills\/([^/]+)$/);
  if (skillMatch && method === 'DELETE') {
    db.prepare('DELETE FROM skills WHERE id = ?').run(decodeURIComponent(skillMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // Agents CRUD
  if (path === '/api/agents' && method === 'GET') return sendJson(res, 200, db.prepare('SELECT * FROM agents ORDER BY created_at ASC').all());
  if (path === '/api/agents' && method === 'POST') {
    const b = await readBody(req);
    const id = uid(), ts = now();
    db.prepare('INSERT INTO agents (id,name,description,avatar_color,system_prompt,model,tools_json,enabled,created_at) VALUES (?,?,?,?,?,?,?,1,?)')
      .run(id, b.name, b.description || '', b.avatar_color || '#7F75AE', b.system_prompt || '', b.model || 'auto', JSON.stringify(b.tools || []), ts);
    return sendJson(res, 201, db.prepare('SELECT * FROM agents WHERE id = ?').get(id));
  }
  const agentMatch = path.match(/^\/api\/agents\/([^/]+)$/);
  if (agentMatch && method === 'DELETE') {
    db.prepare('DELETE FROM agents WHERE id = ?').run(decodeURIComponent(agentMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // MCP Servers CRUD
  if (path === '/api/mcp' && method === 'GET') return sendJson(res, 200, db.prepare('SELECT * FROM mcp_servers ORDER BY created_at ASC').all());
  if (path === '/api/mcp' && method === 'POST') {
    const b = await readBody(req);
    const id = uid(), ts = now();
    db.prepare('INSERT INTO mcp_servers (id,name,url,transport,enabled,status,description,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, b.name, b.url, b.transport || 'http', b.enabled ? 1 : 0, b.enabled ? 'configured' : 'disconnected', b.description || '', ts);
    return sendJson(res, 201, db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(id));
  }
  const mcpMatch = path.match(/^\/api\/mcp\/([^/]+)$/);
  if (mcpMatch && method === 'PATCH') {
    const id = decodeURIComponent(mcpMatch[1]);
    const b = await readBody(req);
    const row = db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(id);
    if (!row) return sendJson(res, 404, { error: 'Not found' });
    const enabled = b.enabled !== undefined ? (b.enabled ? 1 : 0) : row.enabled;
    db.prepare('UPDATE mcp_servers SET enabled=?, status=? WHERE id=?').run(enabled, enabled ? 'configured' : 'disconnected', id);
    return sendJson(res, 200, db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(id));
  }
  if (mcpMatch && method === 'DELETE') {
    db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(decodeURIComponent(mcpMatch[1]));
    return sendJson(res, 200, { ok: true });
  }
  const mcpProbeMatch = path.match(/^\/api\/mcp\/([^/]+)\/probe$/);
  if (mcpProbeMatch && method === 'POST') {
    const id = decodeURIComponent(mcpProbeMatch[1]);
    const row = db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(id);
    if (!row) return sendJson(res, 404, { error: 'Not found' });
    let result;
    if (row.transport === 'stdio') {
      const parts = row.url.trim().split(/\s+/);
      result = await probeStdioMcp(parts[0], parts.slice(1));
    } else {
      result = await probeMcpServer(row.url);
    }
    db.prepare('UPDATE mcp_servers SET status = ? WHERE id = ?').run(result.status, id);
    return sendJson(res, 200, { ...result, server: db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(id) });
  }

  // Binary Document Import (PDF via pdftotext, DOCX/XLSX/ODT via unzip+XML, text/code)
  if (path === '/api/attachments/parse' && method === 'POST') {
    const b = await readBody(req);
    const filename = String(b.name || 'file.txt');
    const mimeType = String(b.mime_type || 'application/octet-stream');
    const dataUrl = String(b.data_url || '');
    const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const buffer = Buffer.from(b64, 'base64');
    const parsed = await parseDocumentBuffer(filename, mimeType, buffer);
    return sendJson(res, 200, { name: filename, mime_type: mimeType, size: buffer.length, ...parsed });
  }

  // Real Model Manager API (Ollama + HuggingFace GGUF catalog)
  if (path === '/api/models/ollama' && method === 'GET') {
    const settings = getAllSettings();
    const base = (settings.ollamaUrl || 'http://127.0.0.1:11434').replace(/\/$/, '');
    try {
      const r = await fetch(`${base}/api/tags`);
      if (!r.ok) return sendJson(res, 200, { online: false, models: [] });
      const data = await r.json();
      return sendJson(res, 200, { online: true, models: data.models || [] });
    } catch {
      return sendJson(res, 200, { online: false, models: [] });
    }
  }
  if (path === '/api/models/pull' && method === 'POST') {
    const b = await readBody(req);
    const modelName = String(b.name || '').trim();
    if (!modelName) return sendJson(res, 400, { error: 'Model name required' });
    const settings = getAllSettings();
    const base = (settings.ollamaUrl || 'http://127.0.0.1:11434').replace(/\/$/, '');
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    const emit = (d) => res.write(`data: ${JSON.stringify(d)}\n\n`);
    try {
      const r = await fetch(`${base}/api/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: modelName, stream: true }),
      });
      if (!r.ok || !r.body) {
        emit({ error: `Ollama returned HTTP ${r.status}` });
        return res.end();
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const l of lines) {
          if (l.trim()) res.write(`data: ${l.trim()}\n\n`);
        }
      }
      emit({ status: 'success', done: true });
    } catch (err) {
      emit({ error: String(err.message || err) });
    }
    return res.end();
  }
  const ollamaDelMatch = path.match(/^\/api\/models\/ollama\/(.+)$/);
  if (ollamaDelMatch && method === 'DELETE') {
    const name = decodeURIComponent(ollamaDelMatch[1]);
    const settings = getAllSettings();
    const base = (settings.ollamaUrl || 'http://127.0.0.1:11434').replace(/\/$/, '');
    const r = await fetch(`${base}/api/delete`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    return sendJson(res, r.ok ? 200 : r.status, { ok: r.ok, name });
  }
  if (path === '/api/models/hf' && method === 'GET') {
    const q = (url.searchParams.get('q') || 'gguf').trim();
    try {
      const r = await fetch(`https://huggingface.co/api/models?search=${encodeURIComponent(q)}&filter=gguf&sort=downloads&direction=-1&limit=12`);
      if (!r.ok) return sendJson(res, 200, { ok: false, models: [] });
      const list = await r.json();
      return sendJson(res, 200, {
        ok: true,
        models: list.map((m) => ({
          id: m.id,
          downloads: m.downloads || 0,
          likes: m.likes || 0,
          pipeline: m.pipeline_tag || 'text-generation',
          updatedAt: m.lastModified || '',
        })),
      });
    } catch (err) {
      return sendJson(res, 200, { ok: false, error: String(err.message || err), models: [] });
    }
  }

  // Images Studio
  if (path === '/api/images' && method === 'GET') return sendJson(res, 200, db.prepare('SELECT * FROM images ORDER BY created_at DESC').all());
  if (path === '/api/images/generate' && method === 'POST') {
    const b = await readBody(req);
    const prompt = String(b.prompt || '').trim();
    if (!prompt) return sendJson(res, 400, { error: 'Prompt required' });
    const style = b.style || 'Editorial';
    const aspect = b.aspect || '1:1';
    const settings = getAllSettings();
    let dataUrl = null;
    let model = 'fossai-canvas';

    if (settings.openaiApiKey && b.provider === 'openai') {
      try {
        const size = aspect === '16:9' ? '1792x1024' : aspect === '9:16' ? '1024x1792' : '1024x1024';
        const r = await fetch(`${(settings.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '')}/images/generations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.openaiApiKey}` },
          body: JSON.stringify({ model: 'dall-e-3', prompt: `${prompt} (${style} style)`, size, response_format: 'b64_json' }),
        });
        if (r.ok) {
          const j = await r.json();
          if (j.data?.[0]?.b64_json) {
            dataUrl = `data:image/png;base64,${j.data[0].b64_json}`;
            model = 'dall-e-3';
          }
        }
      } catch {}
    }
    if (!dataUrl) {
      const local = await generateViaLocalWorker({ prompt, style, aspect });
      if (local.ok) {
        dataUrl = local.dataUrl;
        model = local.model;
      }
    }
    if (!dataUrl) dataUrl = generateArtworkSvg(prompt, style, aspect);
    const id = uid(), ts = now();
    db.prepare('INSERT INTO images (id,prompt,style,aspect,model,data_url,created_at) VALUES (?,?,?,?,?,?,?)').run(id, prompt, style, aspect, model, dataUrl, ts);
    return sendJson(res, 201, db.prepare('SELECT * FROM images WHERE id = ?').get(id));
  }
  const imgMatch = path.match(/^\/api\/images\/([^/]+)$/);
  if (imgMatch && method === 'DELETE') {
    db.prepare('DELETE FROM images WHERE id = ?').run(decodeURIComponent(imgMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // Mail Client
  if (path === '/api/mail/accounts' && method === 'GET') return sendJson(res, 200, db.prepare('SELECT * FROM mail_accounts').all());
  if (path === '/api/mail/accounts' && method === 'POST') {
    const b = await readBody(req);
    const id = uid(), ts = now();
    db.prepare('INSERT INTO mail_accounts (id,name,email,provider,imap_host,smtp_host,connected,created_at) VALUES (?,?,?,?,?,?,1,?)')
      .run(id, b.name || b.email, b.email, b.provider || 'imap', b.imap_host || '', b.smtp_host || '', ts);
    return sendJson(res, 201, db.prepare('SELECT * FROM mail_accounts WHERE id = ?').get(id));
  }
  const mailAccMatch = path.match(/^\/api\/mail\/accounts\/([^/]+)$/);
  if (mailAccMatch && method === 'DELETE') {
    db.prepare('DELETE FROM mail_accounts WHERE id = ?').run(decodeURIComponent(mailAccMatch[1]));
    return sendJson(res, 200, { ok: true });
  }
  const mailAccTest = path.match(/^\/api\/mail\/accounts\/([^/]+)\/test$/);
  if (mailAccTest && method === 'POST') {
    const acc = db.prepare('SELECT * FROM mail_accounts WHERE id = ?').get(decodeURIComponent(mailAccTest[1]));
    if (!acc) return sendJson(res, 404, { error: 'Account not found' });
    const [imap, smtp] = await Promise.all([
      acc.imap_host ? probeImap(acc.imap_host, 993) : Promise.resolve({ ok: true, skipped: true }),
      acc.smtp_host ? probeSmtp(acc.smtp_host, 465) : Promise.resolve({ ok: true, skipped: true }),
    ]);
    return sendJson(res, 200, { ok: Boolean(imap.ok && smtp.ok), imap, smtp });
  }
  const mailAccSync = path.match(/^\/api\/mail\/accounts\/([^/]+)\/sync$/);
  if (mailAccSync && method === 'POST') {
    const acc = db.prepare('SELECT * FROM mail_accounts WHERE id = ?').get(decodeURIComponent(mailAccSync[1]));
    if (!acc) return sendJson(res, 404, { error: 'Account not found' });
    const b = await readBody(req);
    const result = await fetchImapInbox({
      host: acc.imap_host || b.host,
      port: b.port || 993,
      username: b.username || acc.email,
      password: b.password,
      limit: b.limit || 15,
    });
    if (!result.ok) return sendJson(res, 200, result);
    const insertMail = db.prepare(
      'INSERT INTO mail_messages (id,account_id,folder,sender_name,sender_email,recipient,subject,snippet,body,is_read,is_starred,labels_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,0,0,?,?)'
    );
    const ts = now();
    let added = 0;
    for (const msg of result.messages) {
      const exists = db.prepare('SELECT id FROM mail_messages WHERE subject = ? AND sender_email = ?').get(msg.subject, msg.sender_email);
      if (!exists) {
        insertMail.run(uid(), acc.id, 'inbox', msg.sender_name, msg.sender_email, msg.recipient, msg.subject, msg.snippet, msg.body, JSON.stringify(['IMAP']), ts - msg.external_idx * 1000);
        added++;
      }
    }
    return sendJson(res, 200, { ok: true, fetched: result.messages.length, added });
  }

  // Speech / Audio Tools & Local Transcription
  if (path === '/api/audio/tools' && method === 'GET') {
    return sendJson(res, 200, await detectSpeechTools());
  }
  if (path === '/api/audio/transcribe' && method === 'POST') {
    const b = await readBody(req);
    const dataUrl = String(b.data_url || '');
    const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const buffer = Buffer.from(b64, 'base64');
    return sendJson(res, 200, await transcribeAudioBuffer(b.name || 'audio.webm', buffer));
  }

  // Extensions (Discord / Slack webhooks)
  if (path === '/api/extensions' && method === 'GET') {
    return sendJson(res, 200, getAllSettings().extensions || []);
  }
  if (path === '/api/extensions' && method === 'POST') {
    const b = await readBody(req);
    const list = Array.isArray(getAllSettings().extensions) ? [...getAllSettings().extensions] : [];
    const entry = { id: uid(), kind: b.kind || 'discord', name: b.name || 'Webhook', webhookUrl: b.webhookUrl || '', createdAt: now() };
    list.push(entry);
    setSetting('extensions', list);
    return sendJson(res, 201, entry);
  }
  const extDel = path.match(/^\/api\/extensions\/([^/]+)$/);
  if (extDel && method === 'DELETE') {
    const id = decodeURIComponent(extDel[1]);
    const list = (Array.isArray(getAllSettings().extensions) ? getAllSettings().extensions : []).filter((e) => e.id !== id);
    setSetting('extensions', list);
    return sendJson(res, 200, { ok: true });
  }
  const extTest = path.match(/^\/api\/extensions\/([^/]+)\/test$/);
  if (extTest && method === 'POST') {
    const id = decodeURIComponent(extTest[1]);
    const entry = (Array.isArray(getAllSettings().extensions) ? getAllSettings().extensions : []).find((e) => e.id === id);
    if (!entry || !entry.webhookUrl) return sendJson(res, 404, { error: 'Extension webhook not found' });
    try {
      const payload = entry.kind === 'slack' ? { text: 'Test message from fossai on Linux.' } : { content: 'Test message from fossai on Linux.' };
      const r = await fetch(entry.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      return sendJson(res, 200, { ok: r.ok, status: r.status });
    } catch (err) {
      return sendJson(res, 200, { ok: false, error: err.message });
    }
  }

  // Link / Companion Pairing Info
  if (path === '/api/link/info' && method === 'GET') {
    const ip = getLanIp();
    const settings = getAllSettings();
    let token = settings.linkToken;
    if (!token) {
      token = uid().slice(0, 8).toUpperCase();
      setSetting('linkToken', token);
    }
    return sendJson(res, 200, { ip, port: PORT, url: `http://${ip}:${PORT}/?pair=${token}`, token });
  }

  // Native Local GGUF Engine APIs
  if (path === '/api/engine/status' && method === 'GET') {
    return sendJson(res, 200, await getEngineStatus());
  }
  if (path === '/api/engine/models' && method === 'GET') {
    const s = getAllSettings();
    const extraPaths = Array.isArray(s.customGgufPaths) ? [...s.customGgufPaths] : [];
    if (s.defaultProvider === 'fossai-infer' && s.defaultModel && s.defaultModel.endsWith('.gguf')) {
      extraPaths.push(s.defaultModel);
    }
    return sendJson(res, 200, { models: discoverGgufModels([], extraPaths) });
  }
  if (path === '/api/engine/inspect' && method === 'POST') {
    const b = await readBody(req);
    if (!b.path) return sendJson(res, 400, { error: 'path required' });
    try {
      return sendJson(res, 200, { ok: true, ...parseGgufFile(b.path) });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }
  if (path === '/api/engine/start' && method === 'POST') {
    const b = await readBody(req);
    const out = await startLocalGgufServer(b.path, { port: b.port || 4320, ctxSize: b.ctxSize || 4096, gpuLayers: b.gpuLayers ?? 99 });
    if (out.ok) {
      const s = getAllSettings();
      const prev = Array.isArray(s.customGgufPaths) ? s.customGgufPaths : [];
      if (b.path && !prev.includes(b.path)) {
        setSetting('customGgufPaths', [b.path, ...prev]);
      }
      if (out.backend === 'fossai-infer') {
        setSetting('defaultProvider', 'fossai-infer');
        setSetting('defaultModel', out.model);
      } else if (out.url) {
        setSetting('customBaseUrl', out.url);
      }
    }
    return sendJson(res, 200, out);
  }
  if (path === '/api/engine/stop' && method === 'POST') {
    return sendJson(res, 200, stopLocalGgufServer());
  }
  if (path === '/api/engine/pick-file' && method === 'POST') {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);
    try {
      const { stdout } = await execFileAsync('zenity', ['--file-selection', '--title=Select GGUF Model', '--file-filter=GGUF Models | *.gguf'], { timeout: 120000 });
      const picked = stdout.trim();
      return sendJson(res, 200, picked ? { ok: true, path: picked } : { ok: false, cancelled: true });
    } catch {
      return sendJson(res, 200, { ok: false, cancelled: true });
    }
  }

  // OAuth2 PKCE Mail Login (Google & Microsoft)
  if (path === '/api/oauth/status' && method === 'GET') {
    return sendJson(res, 200, getOAuthStatus());
  }
  if (path === '/api/oauth/start' && method === 'POST') {
    const b = await readBody(req);
    const redirectUri = `http://127.0.0.1:${PORT}/api/oauth/callback`;
    return sendJson(res, 200, startOAuthFlow(b.provider, b.clientId, redirectUri));
  }
  if (path === '/api/oauth/callback' && method === 'GET') {
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code') || '';
    const out = await completeOAuthCallback(state, code);
    return sendJson(res, out.ok ? 200 : 400, out);
  }

  // Diarization / Nemotron-3 / Whisper status
  if (path === '/api/audio/diarization' && method === 'GET') {
    return sendJson(res, 200, await getDiarizationStatus());
  }

  // Local Flux / SD Image Worker status
  if (path === '/api/images/worker' && method === 'GET') {
    return sendJson(res, 200, await getImageWorkerStatus());
  }

  // Discord & Slack Bot Gateway endpoints
  if (path === '/api/gateway/slack' && method === 'POST') {
    const b = await readBody(req);
    const out = handleSlackEvent(b);
    return sendJson(res, out.status, out.payload);
  }
  if (path === '/api/gateway/discord' && method === 'POST') {
    const b = await readBody(req);
    const out = handleDiscordEvent(b);
    return sendJson(res, out.status, out.payload);
  }
  if (path === '/api/gateway/events' && method === 'GET') {
    return sendJson(res, 200, { events: listGatewayEvents() });
  }

  // Self-hosted LAN/Tailscale Relay (clean-room replacement for askloci.ai)
  if (path === '/api/relay/status' && method === 'GET') {
    return sendJson(res, 200, getRelayStatus(PORT));
  }
  if (path === '/api/relay/pair' && method === 'POST') {
    const b = await readBody(req);
    const deviceId = String(b.deviceId || uid().slice(0, 8));
    return sendJson(res, 200, { ok: true, deviceId, token: signRelayToken(deviceId) });
  }
  if (path === '/api/relay/push' && method === 'POST') {
    const b = await readBody(req);
    if (!verifyRelayToken(b.token)) return sendJson(res, 401, { error: 'Invalid relay token' });
    return sendJson(res, 201, { ok: true, message: pushRelayMessage(b.deviceId || 'device', b.content || '') });
  }
  if (path === '/api/relay/messages' && method === 'GET') {
    return sendJson(res, 200, { messages: listRelayMessages() });
  }

  // Android AppFunction parity: extractInvoice, listApprovedDocuments, summarizeDocument, OCR
  if (path === '/api/documents/invoice' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, { ok: true, ...extractInvoiceFields(b.text || '') });
  }
  if (path === '/api/appfunctions/documents' && method === 'GET') {
    const docs = db.prepare('SELECT id, name, mime_type, size_bytes, created_at FROM files ORDER BY created_at DESC LIMIT 50').all();
    return sendJson(res, 200, { ok: true, documents: docs.map((d) => ({ document_id: d.id, display_name: d.name, mime_type: d.mime_type, size_bytes: d.size_bytes })) });
  }
  if (path === '/api/appfunctions/summarize' && method === 'POST') {
    const b = await readBody(req);
    const text = String(b.text || '').trim();
    const lines = text.split('\n').filter(Boolean);
    const excerpts = lines.slice(0, 5).map((line, i) => ({ line: i + 1, excerpt: line.slice(0, 220) }));
    return sendJson(res, 200, { ok: true, lineCount: lines.length, excerpts, summary: lines.slice(0, 3).join(' ').slice(0, 380) });
  }
  if (path === '/api/documents/ocr' && method === 'POST') {
    const b = await readBody(req);
    const dataUrl = String(b.data_url || '');
    const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    return sendJson(res, 200, await runLocalOcr(b.name || 'image.png', Buffer.from(b64, 'base64')));
  }
  if (path === '/api/documents/ocr/status' && method === 'GET') {
    return sendJson(res, 200, { tesseract: await hasTesseract() });
  }

  // On-demand Model Weight Downloader (Whisper, Nemotron-3, Flux)
  if (path === '/api/weights/catalog' && method === 'GET') {
    return sendJson(res, 200, { ok: true, weights: listWeightCatalog() });
  }
  if (path === '/api/weights/download' && method === 'POST') {
    const b = await readBody(req);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    const emit = (d) => res.write(`data: ${JSON.stringify(d)}\n\n`);
    const out = await downloadWeight(String(b.id || ''), emit);
    emit(out);
    return res.end();
  }
  const weightDel = path.match(/^\/api\/weights\/([^/]+)\/([^/]+)$/);
  if (weightDel && method === 'DELETE') {
    return sendJson(res, 200, deleteWeight(decodeURIComponent(weightDel[1]), decodeURIComponent(weightDel[2])));
  }

  // Local TTS / Speech Synthesis (Piper, espeak-ng, spd-say, OpenAI TTS)
  if (path === '/api/tts/status' && method === 'GET') {
    return sendJson(res, 200, await getTtsStatus());
  }
  if (path === '/api/tts/speak' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, await synthesizeSpeech(b.text || '', { voice: b.voice, provider: b.provider }));
  }

  // Diagnostics
  if (path === '/api/diagnostics' && method === 'GET') {
    return sendJson(res, 200, await gatherDiagnostics(db, PORT));
  }
  if (path === '/api/mail' && method === 'GET') {
    const folder = url.searchParams.get('folder') || 'inbox';
    const rows = folder === 'starred'
      ? db.prepare('SELECT * FROM mail_messages WHERE is_starred = 1 ORDER BY created_at DESC').all()
      : db.prepare('SELECT * FROM mail_messages WHERE folder = ? ORDER BY created_at DESC').all(folder);
    return sendJson(res, 200, rows);
  }
  if (path === '/api/mail' && method === 'POST') {
    const b = await readBody(req);
    const id = uid(), ts = now();
    const folder = b.folder || 'sent';
    db.prepare('INSERT INTO mail_messages (id,account_id,folder,sender_name,sender_email,recipient,subject,snippet,body,is_read,is_starred,labels_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,1,0,?,?)')
      .run(id, 'mail-local', folder, 'You', 'you@fossai.local', b.recipient || '', b.subject || '(No subject)', String(b.body || '').slice(0, 120), b.body || '', JSON.stringify([]), ts);
    return sendJson(res, 201, db.prepare('SELECT * FROM mail_messages WHERE id = ?').get(id));
  }
  const mailMatch = path.match(/^\/api\/mail\/([^/]+)$/);
  if (mailMatch && method === 'PATCH') {
    const id = decodeURIComponent(mailMatch[1]);
    const b = await readBody(req);
    const m = db.prepare('SELECT * FROM mail_messages WHERE id = ?').get(id);
    if (!m) return sendJson(res, 404, { error: 'Not found' });
    db.prepare('UPDATE mail_messages SET is_read=?, is_starred=?, folder=? WHERE id=?')
      .run(b.is_read !== undefined ? (b.is_read ? 1 : 0) : m.is_read, b.is_starred !== undefined ? (b.is_starred ? 1 : 0) : m.is_starred, b.folder ?? m.folder, id);
    return sendJson(res, 200, db.prepare('SELECT * FROM mail_messages WHERE id = ?').get(id));
  }
  if (mailMatch && method === 'DELETE') {
    db.prepare('DELETE FROM mail_messages WHERE id = ?').run(decodeURIComponent(mailMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // Recordings
  if (path === '/api/recordings' && method === 'GET') return sendJson(res, 200, db.prepare('SELECT * FROM recordings ORDER BY created_at DESC').all());
  if (path === '/api/recordings' && method === 'POST') {
    const b = await readBody(req);
    const id = uid(), ts = now();
    const transcript = b.transcript || '';
    const summary = b.summary || (transcript ? `Key points captured from "${b.title || 'Recording'}": ${transcript.split('.').slice(0, 2).join('.').trim()}.` : '');
    db.prepare('INSERT INTO recordings (id,title,duration_ms,transcript,summary,speakers_json,audio_data_url,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, b.title || 'Untitled recording', b.duration_ms || 0, transcript, summary, JSON.stringify(b.speakers || []), b.audio_data_url || null, ts);
    return sendJson(res, 201, db.prepare('SELECT * FROM recordings WHERE id = ?').get(id));
  }
  const recMatch = path.match(/^\/api\/recordings\/([^/]+)$/);
  if (recMatch && method === 'DELETE') {
    db.prepare('DELETE FROM recordings WHERE id = ?').run(decodeURIComponent(recMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // Slide Decks
  if (path === '/api/slides' && method === 'GET') return sendJson(res, 200, db.prepare('SELECT * FROM slide_decks ORDER BY updated_at DESC').all());
  if (path === '/api/slides' && method === 'POST') {
    const b = await readBody(req);
    const id = uid(), ts = now();
    db.prepare('INSERT INTO slide_decks (id,title,theme,slides_json,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run(id, b.title || 'Untitled deck', b.theme || 'warm-paper', JSON.stringify(b.slides || []), ts, ts);
    return sendJson(res, 201, db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(id));
  }
  const slideMatch = path.match(/^\/api\/slides\/([^/]+)$/);
  if (slideMatch && method === 'PATCH') {
    const id = decodeURIComponent(slideMatch[1]);
    const b = await readBody(req);
    const d = db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(id);
    if (!d) return sendJson(res, 404, { error: 'Not found' });
    db.prepare('UPDATE slide_decks SET title=?, theme=?, slides_json=?, updated_at=? WHERE id=?')
      .run(b.title ?? d.title, b.theme ?? d.theme, b.slides ? JSON.stringify(b.slides) : d.slides_json, now(), id);
    return sendJson(res, 200, db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(id));
  }
  if (slideMatch && method === 'DELETE') {
    db.prepare('DELETE FROM slide_decks WHERE id = ?').run(decodeURIComponent(slideMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // Smart Cursor Quick Action
  if (path === '/api/smart-cursor' && method === 'POST') {
    const b = await readBody(req);
    const action = b.action || 'rewrite';
    const input = String(b.input || '').trim();
    if (!input) return sendJson(res, 400, { error: 'Input text required' });
    let output = input;
    if (action === 'summarize') output = `• ${input.split(/[.!?]+/).filter(Boolean).map((s) => s.trim()).slice(0, 3).join('\n• ')}`;
    else if (action === 'polish') output = input.replace(/\s+/g, ' ').replace(/^./, (c) => c.toUpperCase()) + (/[.!?]$/.test(input) ? '' : '.');
    else if (action === 'explain') output = `In short: ${input.slice(0, 220)}${input.length > 220 ? '…' : ''}\n\nKey takeaway: break the idea into its core input, transformation, and output.`;
    else if (action === 'bullets') output = input.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean).map((s) => `- ${s}`).join('\n');
    const id = uid(), ts = now();
    db.prepare('INSERT INTO smart_cursor_history (id,action,input_text,output_text,created_at) VALUES (?,?,?,?,?)').run(id, action, input, output, ts);
    return sendJson(res, 200, { id, action, input_text: input, output_text: output, created_at: ts });
  }
  if (path === '/api/smart-cursor/history' && method === 'GET') {
    return sendJson(res, 200, db.prepare('SELECT * FROM smart_cursor_history ORDER BY created_at DESC LIMIT 20').all());
  }

  // Backup Export / Clear
  if (path === '/api/backup/export' && method === 'GET') {
    return sendJson(res, 200, {
      exportedAt: new Date().toISOString(),
      app: 'fossai',
      settings: getAllSettings(),
      conversations: db.prepare('SELECT * FROM conversations').all(),
      messages: db.prepare('SELECT * FROM messages').all(),
      memories: db.prepare('SELECT * FROM memories').all(),
      skills: db.prepare('SELECT * FROM skills').all(),
      agents: db.prepare('SELECT * FROM agents').all(),
      mcp_servers: db.prepare('SELECT * FROM mcp_servers').all(),
      images: db.prepare('SELECT id,prompt,style,aspect,model,created_at FROM images').all(),
      mail_messages: db.prepare('SELECT * FROM mail_messages').all(),
      recordings: db.prepare('SELECT id,title,duration_ms,transcript,summary,created_at FROM recordings').all(),
      slide_decks: db.prepare('SELECT * FROM slide_decks').all(),
    });
  }

  // Full-text search across conversations (FTS5 on messages) + memories + mail
  if (path === '/api/search' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) return sendJson(res, 200, { conversations: [], messages: [], memories: [], mail: [] });
    const like = `%${q}%`;
    let ftsHits = [];
    try {
      const safe = q.replace(/["'*]/g, ' ').trim();
      if (safe) {
        ftsHits = db.prepare(`
          SELECT f.message_id, f.conversation_id, c.title, snippet(fts_messages, 2, '[', ']', '…', 14) AS snippet
          FROM fts_messages f
          JOIN conversations c ON c.id = f.conversation_id
          WHERE fts_messages MATCH ?
          LIMIT 10
        `).all(`"${safe}"*`);
      }
    } catch {}
    return sendJson(res, 200, {
      conversations: db.prepare('SELECT id, title, updated_at FROM conversations WHERE title LIKE ? ORDER BY updated_at DESC LIMIT 10').all(like),
      messages: ftsHits,
      memories: db.prepare('SELECT id, content, category FROM memories WHERE content LIKE ? LIMIT 8').all(like),
      mail: db.prepare('SELECT id, subject, sender_name, folder FROM mail_messages WHERE subject LIKE ? OR body LIKE ? LIMIT 8').all(like, like),
    });
  }

  return sendJson(res, 404, { error: `Unknown API route: ${method} ${path}` });
}

function serveStatic(res, pathname) {
  let filePath = join(DIST, pathname === '/' ? 'index.html' : pathname);
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    filePath = join(DIST, 'index.html');
  }
  if (!existsSync(filePath)) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('fossai API server is running. Run "npm run build" to serve the UI.');
  }
  const ext = extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  res.end(readFileSync(filePath));
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    if (await handleExtendedRoutes(req, res, url, readBody)) {
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, url);
    }
    return serveStatic(res, url.pathname);
  } catch (err) {
    console.error('[fossai server error]', err);
    return sendJson(res, 500, { error: String(err.message || err) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`fossai server listening at http://127.0.0.1:${PORT}`);
});
