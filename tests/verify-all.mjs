import assert from 'node:assert/strict';

const BASE = 'http://127.0.0.1:4319';
let passed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}:`, err.message);
    process.exitCode = 1;
  }
}

async function getJson(path) {
  const r = await fetch(`${BASE}${path}`);
  assert.equal(r.status, 200, `GET ${path} returned ${r.status}`);
  return r.json();
}

async function postJson(path, body, expectedStatus = 200) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(r.status, expectedStatus, `POST ${path} returned ${r.status}`);
  return r.json();
}

await check('Health endpoint', async () => {
  const h = await getJson('/api/health');
  assert.equal(h.ok, true);
  assert.equal(h.name, 'fossai');
});

await check('Diagnostics endpoint (Linux binary & CLI tools)', async () => {
  const d = await getJson('/api/diagnostics');
  assert.equal(d.nativeBinary, true);
  assert.equal(d.tools.pdftotext, true);
  assert.equal(d.tools.unzip, true);
  assert.equal(d.tools.ffmpeg, true);
  assert.ok(d.dbBytes > 0);
});

await check('Link pairing info', async () => {
  const l = await getJson('/api/link/info');
  assert.ok(l.url.includes('?pair='));
  assert.ok(l.token.length >= 6);
});

await check('Audio tools detection', async () => {
  const a = await getJson('/api/audio/tools');
  assert.equal(a.ffmpeg, true);
});

await check('Settings read', async () => {
  const s = await getJson('/api/settings');
  assert.ok(s.theme);
});

await check('Skills / Agents / MCP / Mail / Slides seeded', async () => {
  assert.ok((await getJson('/api/skills')).length >= 7);
  assert.ok((await getJson('/api/agents')).length >= 4);
  assert.ok((await getJson('/api/mcp')).length >= 3);
  assert.ok((await getJson('/api/mail?folder=inbox')).length >= 2);
  assert.ok((await getJson('/api/slides')).length >= 1);
});

await check('Model Manager Ollama & HuggingFace APIs', async () => {
  const ol = await getJson('/api/models/ollama');
  assert.equal(typeof ol.online, 'boolean');
  const hf = await getJson('/api/models/hf?q=qwen');
  assert.equal(hf.ok, true);
  assert.ok(hf.models.length > 0);
});

await check('Document parse endpoint (UTF-8)', async () => {
  const b64 = Buffer.from('fossai verification document').toString('base64');
  const p = await postJson('/api/attachments/parse', {
    name: 'test.txt',
    mime_type: 'text/plain',
    data_url: `data:text/plain;base64,${b64}`,
  });
  assert.equal(p.ok, true);
  assert.equal(p.text, 'fossai verification document');
});

await check('MCP HTTP probe (real live handshake)', async () => {
  const res = await postJson('/api/mcp/mcp-github/probe', {});
  assert.ok(['connected', 'auth_required', 'unreachable'].includes(res.status));
});

await check('Extensions CRUD', async () => {
  const created = await postJson('/api/extensions', { kind: 'discord', name: 'Test Hook', webhookUrl: 'https://example.com/hook' }, 201);
  assert.ok(created.id);
  const del = await fetch(`${BASE}/api/extensions/${created.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

await check('SQLite FTS5 search', async () => {
  const res = await getJson('/api/search?q=fossai');
  assert.ok(Array.isArray(res.messages));
  assert.ok(Array.isArray(res.conversations));
});

await check('Smart Cursor rewrite', async () => {
  const res = await postJson('/api/smart-cursor', { action: 'bullets', input: 'one, two, three' });
  assert.equal(res.output_text, '- one\n- two\n- three');
});

await check('Backup export', async () => {
  const b = await getJson('/api/backup/export');
  assert.equal(b.app, 'fossai');
  assert.ok(Array.isArray(b.memories));
});

await check('Memories CRUD', async () => {
  const m = await postJson('/api/memories', { content: 'Test verification memory', category: 'fact' }, 201);
  assert.ok(m.id);
  const del = await fetch(`${BASE}/api/memories/${m.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

await check('Images generate & delete', async () => {
  const img = await postJson('/api/images/generate', { prompt: 'Quiet alpine lake', style: 'Editorial', aspect: '1:1' }, 201);
  assert.ok(img.data_url.startsWith('data:image/'));
  const del = await fetch(`${BASE}/api/images/${img.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

await check('Mail send, star & delete', async () => {
  const m = await postJson('/api/mail', { recipient: 'qa@fossai.local', subject: 'QA Check', body: 'Hello' }, 201);
  assert.ok(m.id);
  const patch = await fetch(`${BASE}/api/mail/${m.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ is_starred: 1 }) });
  assert.equal(patch.status, 200);
  const del = await fetch(`${BASE}/api/mail/${m.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

await check('Recordings create & delete', async () => {
  const r = await postJson('/api/recordings', { title: 'QA Memo', duration_ms: 4000, transcript: 'This is a test memo.' }, 201);
  assert.ok(r.summary);
  const del = await fetch(`${BASE}/api/recordings/${r.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

await check('Slides create, update & delete', async () => {
  const d = await postJson('/api/slides', { title: 'QA Deck', slides: [{ id: 's1', title: 'Hello', bullets: ['One'] }] }, 201);
  assert.ok(d.id);
  const patch = await fetch(`${BASE}/api/slides/${d.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'QA Deck 2' }) });
  assert.equal(patch.status, 200);
  const del = await fetch(`${BASE}/api/slides/${d.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

await check('Streaming chat SSE (calculator tool)', async () => {
  const r = await fetch(`${BASE}/api/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'what is 12 * 14?' }),
  });
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.ok(text.includes('event: meta'));
  assert.ok(text.includes('168'));
  const convMatch = text.match(/"conversationId":"([^"]+)"/);
  if (convMatch) {
    await fetch(`${BASE}/api/conversations/${convMatch[1]}`, { method: 'DELETE' });
  }
});

console.log(`\nVerification complete: ${passed} checks passed.`);
