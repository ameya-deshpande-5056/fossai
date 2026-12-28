import { spawn } from 'node:child_process';

// Real MCP (Model Context Protocol) Streamable HTTP + stdio JSON-RPC client

async function mcpRpc(url, method, params = {}, sessionId = null, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Math.floor(Math.random() * 1e6),
        method,
        params,
      }),
      signal: ctrl.signal,
    });
    const nextSession = res.headers.get('mcp-session-id') || sessionId;
    const ct = res.headers.get('content-type') || '';
    const text = await res.text();

    if (!res.ok) {
      return { ok: false, status: res.status, error: `HTTP ${res.status}: ${text.slice(0, 180)}`, sessionId: nextSession };
    }

    let payload = null;
    if (ct.includes('text/event-stream')) {
      for (const line of text.split('\n')) {
        if (line.startsWith('data:')) {
          const raw = line.slice(5).trim();
          if (!raw) continue;
          try {
            payload = JSON.parse(raw);
            break;
          } catch {}
        }
      }
    } else {
      try {
        payload = JSON.parse(text);
      } catch {
        return { ok: false, status: res.status, error: 'Non-JSON response from MCP server', sessionId: nextSession };
      }
    }

    if (payload?.error) {
      return { ok: false, status: res.status, error: payload.error.message || JSON.stringify(payload.error), sessionId: nextSession };
    }
    return { ok: true, status: res.status, result: payload?.result ?? payload, sessionId: nextSession };
  } catch (err) {
    return { ok: false, status: 0, error: String(err.message || err), sessionId };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeMcpServer(url) {
  const started = Date.now();
  const init = await mcpRpc(url, 'initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'fossai', version: '1.0.0' },
  });
  if (!init.ok) {
    return {
      ok: false,
      status: init.status === 401 || init.status === 403 ? 'auth_required' : 'unreachable',
      error: init.error,
      tools: [],
      durationMs: Date.now() - started,
    };
  }
  const listed = await mcpRpc(url, 'tools/list', {}, init.sessionId);
  const tools = Array.isArray(listed.result?.tools)
    ? listed.result.tools.map((t) => ({ name: t.name, description: t.description || '' }))
    : [];
  return {
    ok: true,
    status: 'connected',
    serverInfo: init.result?.serverInfo || null,
    tools,
    durationMs: Date.now() - started,
  };
}

export async function callMcpTool(url, toolName, args = {}) {
  const init = await mcpRpc(url, 'initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'fossai', version: '1.0.0' },
  });
  if (!init.ok) return { ok: false, error: init.error };
  return mcpRpc(url, 'tools/call', { name: toolName, arguments: args }, init.sessionId);
}

export function probeStdioMcp(command, args = [], timeoutMs = 8000) {
  const started = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    let buf = '';
    const finish = (res) => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGTERM'); } catch {}
      resolve({ ...res, durationMs: Date.now() - started });
    };
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => finish({ ok: false, status: 'timeout', error: 'MCP stdio handshake timed out', tools: [] }), timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      finish({ ok: false, status: 'error', error: err.message, tools: [] });
    });

    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 1 && msg.result) {
            child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
          } else if (msg.id === 2) {
            clearTimeout(timer);
            const tools = Array.isArray(msg.result?.tools)
              ? msg.result.tools.map((t) => ({ name: t.name, description: t.description || '' }))
              : [];
            finish({ ok: true, status: 'connected', tools });
          }
        } catch {}
      }
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fossai', version: '1.0.0' } },
      }) + '\n'
    );
  });
}
