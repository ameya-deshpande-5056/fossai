// server/routes-extended.mjs — Clean modular router for all extended Loci parity endpoints
import { db, uid, now } from './db.mjs';
import { inferDaemon } from './infer-daemon.mjs';
import {
  listToolApprovals, setToolApprovalLevel, recordConsent,
  listNudges, dismissNudge,
  calendarList, calendarCreate, calendarDelete, calendarUndoLast, calendarExportIcs,
  toolExaSearch, toolStructuredGrounding, toolPlaces, toolConvertUnits,
  scratchpadList, scratchpadSave,
  indexCodeDirectory, searchCodeSymbols,
  toolShellRun, getShellJob, toolDeviceStatus,
  listScheduledTasks, createScheduledTask, getDayPlan,
  runDeepResearch, toolSubagentRun, toolCreateVideo,
} from './tools-extended.mjs';
import { listAgentModels, handleOpenAiChatCompletions, handleAgentMcpRequest } from './agent-api.mjs';
import { createPairingBundle, registerPeer, listPeers, grantConversationMirror } from './link-protocol.mjs';
import {
  exportSlidesToPdfBuffer, encryptBackupPayload, decryptBackupPayload,
  scrubMemoryText, importMemories, listCustomVoices, addCustomVoice,
  scanBarcodeFromFile, sendDesktopNotification, getLoginItemStatus, setLoginItem, checkForUpdates,
} from './media-vision.mjs';
import { purgeExpiredTemporaryChats } from './db-migrations.mjs';

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

export async function handleExtendedRoutes(req, res, url, readBody) {
  const path = url.pathname;
  const method = req.method || 'GET';

  // --- OpenAI-compatible & MCP Agent API ---
  if (path === '/v1/models' && method === 'GET') return sendJson(res, 200, listAgentModels()), true;
  if (path === '/v1/chat/completions' && method === 'POST') {
    const body = await readBody(req);
    await handleOpenAiChatCompletions(body, res);
    return true;
  }
  if (path === '/mcp' && method === 'POST') {
    const body = await readBody(req);
    const out = await handleAgentMcpRequest(body);
    return sendJson(res, 200, out), true;
  }

  // --- Inference Daemon Control ---
  if (path === '/api/system/daemon' && method === 'GET') {
    const resStats = await inferDaemon.getResidency().catch(() => ({ ok: false }));
    return sendJson(res, 200, { status: inferDaemon.status(), residency: resStats }), true;
  }
  if (path === '/api/system/daemon' && method === 'POST') {
    const body = await readBody(req);
    if (body.action === 'shed') return sendJson(res, 200, await inferDaemon.shedContext()), true;
    if (body.action === 'restore') return sendJson(res, 200, await inferDaemon.restoreContext()), true;
    if (body.action === 'save_kv') return sendJson(res, 200, await inferDaemon.saveKv(body.conversation_id || 'default')), true;
    if (body.action === 'restore_kv') return sendJson(res, 200, await inferDaemon.restoreKv(body.conversation_id || 'default')), true;
    if (body.action === 'rewind') return sendJson(res, 200, await inferDaemon.rewind(Number(body.prefix_len || 0))), true;
    if (body.action === 'load_lora') return sendJson(res, 200, await inferDaemon.loadLora(body.path || '')), true;
    return sendJson(res, 200, { ok: true, status: inferDaemon.status() }), true;
  }

  // --- Temporary Chat Auto-Purge ---
  if (path.match(/^\/api\/conversations\/[^/]+\/temporary$/) && method === 'POST') {
    const convId = path.split('/')[3];
    const body = await readBody(req);
    const ttlMs = Number(body.ttl_ms || 3600 * 1000);
    db.prepare(
      'INSERT OR REPLACE INTO temporary_chat_purges (conversation_id, purge_after, reason, created_at) VALUES (?, ?, ?, ?)'
    ).run(convId, now() + ttlMs, body.reason || 'temporary', now());
    return sendJson(res, 200, { ok: true, conversation_id: convId, purge_after: now() + ttlMs }), true;
  }
  if (path === '/api/conversations/purge-temp' && method === 'POST') {
    return sendJson(res, 200, { ok: true, purged: purgeExpiredTemporaryChats(db) }), true;
  }

  // --- Calendar ---
  if (path === '/api/calendar' && method === 'GET') {
    return sendJson(res, 200, { events: calendarList({ fromIso: url.searchParams.get('from'), toIso: url.searchParams.get('to') }) }), true;
  }
  if (path === '/api/calendar' && method === 'POST') {
    return sendJson(res, 200, calendarCreate(await readBody(req))), true;
  }
  if (path === '/api/calendar/undo' && method === 'POST') return sendJson(res, 200, calendarUndoLast()), true;
  if (path === '/api/calendar/export.ics' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="fossai-calendar.ics"' });
    res.end(calendarExportIcs());
    return true;
  }
  if (path.startsWith('/api/calendar/') && method === 'DELETE') {
    return sendJson(res, 200, calendarDelete(path.split('/')[3])), true;
  }

  // --- Tool Approvals, Consent & Nudges ---
  if (path === '/api/tools/approvals' && method === 'GET') return sendJson(res, 200, { approvals: listToolApprovals() }), true;
  if (path === '/api/tools/approvals' && method === 'POST') {
    const body = await readBody(req);
    const out = setToolApprovalLevel(body.tool_name, body.approval_level);
    recordConsent('set_approval', body.tool_name, body.approval_level);
    return sendJson(res, 200, out), true;
  }
  if (path === '/api/nudges' && method === 'GET') return sendJson(res, 200, { nudges: listNudges() }), true;
  if (path.match(/^\/api\/nudges\/[^/]+\/dismiss$/) && method === 'POST') {
    return sendJson(res, 200, dismissNudge(path.split('/')[3])), true;
  }

  // --- Extended Tools ---
  if (path === '/api/tools/exa' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, await toolExaSearch(b.query || '', b.apiKey)), true;
  }
  if (path === '/api/tools/grounding' && method === 'GET') {
    return sendJson(res, 200, toolStructuredGrounding(url.searchParams.get('domain') || 'zones', url.searchParams.get('q') || '')), true;
  }
  if (path === '/api/tools/places' && method === 'GET') {
    return sendJson(res, 200, await toolPlaces(url.searchParams.get('q') || '')), true;
  }
  if (path === '/api/tools/units' && method === 'GET') {
    return sendJson(res, 200, toolConvertUnits(Number(url.searchParams.get('value') || 0), url.searchParams.get('from') || 'm', url.searchParams.get('to') || 'ft')), true;
  }
  if (path === '/api/tools/code/index' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, indexCodeDirectory(b.dir || process.cwd())), true;
  }
  if (path === '/api/tools/code/search' && method === 'GET') {
    return sendJson(res, 200, { symbols: searchCodeSymbols(url.searchParams.get('q') || '') }), true;
  }
  if (path === '/api/tools/shell' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, await toolShellRun(b.command || 'echo ok', { background: Boolean(b.background), cwd: b.cwd })), true;
  }
  if (path.startsWith('/api/tools/shell/') && method === 'GET') {
    return sendJson(res, 200, getShellJob(path.split('/')[4])), true;
  }
  if (path === '/api/tools/device' && method === 'GET') return sendJson(res, 200, toolDeviceStatus()), true;
  if (path === '/api/tools/subagent' && method === 'POST') return sendJson(res, 200, await toolSubagentRun(await readBody(req))), true;
  if (path === '/api/tools/video' && method === 'POST') return sendJson(res, 200, await toolCreateVideo(await readBody(req))), true;

  // --- Deep Research, Tasks, Day Plan & Scratchpad ---
  if (path === '/api/research' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, await runDeepResearch(b.query || '', { maxSteps: b.maxSteps || 3 })), true;
  }
  if (path === '/api/research' && method === 'GET') {
    return sendJson(res, 200, { runs: db.prepare('SELECT id, query, status, created_at FROM research_runs ORDER BY created_at DESC LIMIT 20').all() }), true;
  }
  if (path === '/api/tasks' && method === 'GET') return sendJson(res, 200, { tasks: listScheduledTasks() }), true;
  if (path === '/api/tasks' && method === 'POST') return sendJson(res, 200, createScheduledTask(await readBody(req))), true;
  if (path === '/api/day-plan' && method === 'GET') return sendJson(res, 200, getDayPlan(url.searchParams.get('date') || undefined)), true;
  if (path === '/api/scratchpad' && method === 'GET') return sendJson(res, 200, { notes: scratchpadList() }), true;
  if (path === '/api/scratchpad' && method === 'POST') return sendJson(res, 200, scratchpadSave(await readBody(req))), true;

  // --- Recipes Scene ---
  if (path === '/api/recipes' && method === 'GET') {
    const rows = db.prepare('SELECT * FROM recipes ORDER BY updated_at DESC').all().map((r) => ({
      ...r,
      ingredients: r.ingredients_json ? JSON.parse(r.ingredients_json) : [],
      steps: r.steps_json ? JSON.parse(r.steps_json) : [],
      tags: r.tags_json ? JSON.parse(r.tags_json) : [],
    }));
    return sendJson(res, 200, { recipes: rows }), true;
  }
  if (path === '/api/recipes' && method === 'POST') {
    const b = await readBody(req);
    const id = b.id || uid();
    const ts = now();
    db.prepare(
      'INSERT OR REPLACE INTO recipes (id, title, servings, prep_minutes, ingredients_json, steps_json, notes, tags_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, b.title || 'Untitled Recipe', b.servings || 2, b.prep_minutes || 15, JSON.stringify(b.ingredients || []), JSON.stringify(b.steps || []), b.notes || '', JSON.stringify(b.tags || []), ts, ts);
    return sendJson(res, 200, { ok: true, id }), true;
  }
  if (path.startsWith('/api/recipes/') && method === 'DELETE') {
    db.prepare('DELETE FROM recipes WHERE id = ?').run(path.split('/')[3]);
    return sendJson(res, 200, { ok: true }), true;
  }

  // --- Slide Deck PDF Export ---
  if (path === '/api/slides/export-pdf' && method === 'POST') {
    const b = await readBody(req);
    const pdfBuf = exportSlidesToPdfBuffer(b.title || 'fossai Deck', b.slides || []);
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="fossai-slides.pdf"',
      'Content-Length': pdfBuf.length,
    });
    res.end(pdfBuf);
    return true;
  }

  // --- Encrypted Native Backup ---
  if (path === '/api/backup/export-encrypted' && method === 'POST') {
    const b = await readBody(req);
    const dump = {
      exportedAt: new Date().toISOString(),
      conversations: db.prepare('SELECT * FROM conversations').all(),
      messages: db.prepare('SELECT * FROM messages').all(),
      memories: db.prepare('SELECT * FROM memories').all(),
      recipes: db.prepare('SELECT * FROM recipes').all(),
      calendar_events: db.prepare('SELECT * FROM calendar_events').all(),
    };
    return sendJson(res, 200, encryptBackupPayload(dump, b.passphrase || 'fossai-local')), true;
  }
  if (path === '/api/backup/import-encrypted' && method === 'POST') {
    const b = await readBody(req);
    try {
      const restored = decryptBackupPayload(b.envelope, b.passphrase || 'fossai-local');
      return sendJson(res, 200, { ok: true, counts: { conversations: restored.conversations?.length || 0, messages: restored.messages?.length || 0, memories: restored.memories?.length || 0 } }), true;
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: `Decryption failed: ${err.message}` }), true;
    }
  }

  // --- Memory Scrubbing & Bring Memories ---
  if (path === '/api/memories/scrub' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, { ok: true, scrubbed: scrubMemoryText(b.text || '') }), true;
  }
  if (path === '/api/memories/import' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, importMemories(b.items || [], b.originApp || 'external')), true;
  }

  // --- Custom Voices & Barcode ---
  if (path === '/api/voices' && method === 'GET') return sendJson(res, 200, { voices: listCustomVoices() }), true;
  if (path === '/api/voices' && method === 'POST') return sendJson(res, 200, addCustomVoice(await readBody(req))), true;
  if (path === '/api/vision/barcode' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, await scanBarcodeFromFile(b.path || '')), true;
  }

  // --- Link Pairing (QR + PSK-TLS + Mirror Grants) ---
  if (path === '/api/link/pairing' && method === 'GET') {
    return sendJson(res, 200, createPairingBundle(url.searchParams.get('host') || undefined)), true;
  }
  if (path === '/api/link/peers' && method === 'GET') return sendJson(res, 200, { peers: listPeers() }), true;
  if (path === '/api/link/peers' && method === 'POST') return sendJson(res, 200, registerPeer(await readBody(req))), true;
  if (path === '/api/link/mirror' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, grantConversationMirror(b.conversation_id, b.peer_id, b.readonly !== false)), true;
  }

  // --- Bots & Channels ---
  if (path === '/api/bots/channels' && method === 'GET') {
    return sendJson(res, 200, { channels: db.prepare('SELECT * FROM bot_channels ORDER BY created_at DESC').all() }), true;
  }
  if (path === '/api/bots/channels' && method === 'POST') {
    const b = await readBody(req);
    const id = uid();
    db.prepare('INSERT INTO bot_channels (id, platform, channel_name, webhook_url, token_masked, enabled, voice_enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)').run(
      id, b.platform || 'discord', b.channel_name || 'general', b.webhook_url || '', b.token ? '••••' + String(b.token).slice(-4) : '', b.voice_enabled ? 1 : 0, now()
    );
    return sendJson(res, 200, { ok: true, id }), true;
  }
  if (path.startsWith('/api/bots/channels/') && method === 'DELETE') {
    db.prepare('DELETE FROM bot_channels WHERE id = ?').run(path.split('/')[4]);
    return sendJson(res, 200, { ok: true }), true;
  }

  // --- Usage Stats & Token Meter ---
  if (path === '/api/usage' && method === 'GET') {
    const totals = db.prepare('SELECT COUNT(*) AS turns, COALESCE(SUM(prompt_tokens),0) AS prompt_tokens, COALESCE(SUM(completion_tokens),0) AS completion_tokens FROM usage_events').get();
    const convCount = db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n;
    const msgCount = db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;
    const memCount = db.prepare('SELECT COUNT(*) AS n FROM memories').get().n;
    return sendJson(res, 200, { ...totals, conversations: convCount, messages: msgCount, memories: memCount, byProvider: db.prepare('SELECT provider, COUNT(*) AS calls, COALESCE(SUM(completion_tokens),0) AS tokens FROM usage_events GROUP BY provider').all() }), true;
  }

  // --- Host Shell: Autostart / Auto-update / Desktop Notify ---
  if (path === '/api/system/autostart' && method === 'GET') return sendJson(res, 200, getLoginItemStatus()), true;
  if (path === '/api/system/autostart' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, setLoginItem(Boolean(b.enabled))), true;
  }
  if (path === '/api/system/update-check' && method === 'GET') return sendJson(res, 200, await checkForUpdates('1.0.0')), true;
  if (path === '/api/system/notify' && method === 'POST') {
    const b = await readBody(req);
    return sendJson(res, 200, await sendDesktopNotification(b.title || 'fossai', b.body || '')), true;
  }

  return false;
}
