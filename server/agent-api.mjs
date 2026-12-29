// server/agent-api.mjs — Local OpenAI-compatible + MCP + Structured Extract Agent API
import { db } from './db.mjs';
import { streamReply as streamChat } from './providers.mjs';
import { extractInvoiceFields } from './invoice.mjs';

export function listAgentModels() {
  return {
    object: 'list',
    data: [
      { id: 'fossai-local', object: 'model', created: 1700000000, owned_by: 'fossai' },
      { id: 'fossai-infer', object: 'model', created: 1700000000, owned_by: 'fossai-native' },
    ],
  };
}

export async function handleOpenAiChatCompletions(body, res) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const model = body?.model || 'fossai-local';
  const stream = Boolean(body?.stream);
  let fullText = '';

  if (stream) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    await streamChat({
      provider: 'auto',
      model,
      systemPrompt: 'You are fossai, served via the local OpenAI-compatible Agent API.',
      messages,
      onDelta: (chunk) => {
        fullText += chunk;
        const evt = {
          id: `chatcmpl-${Date.now()}`,
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }],
        };
        res.write(`data: ${JSON.stringify(evt)}\n\n`);
      },
    });
    res.write(`data: [DONE]\n\n`);
    res.end();
    return;
  }

  const out = await streamChat({
    provider: 'auto',
    model,
    systemPrompt: 'You are fossai, served via the local OpenAI-compatible Agent API.',
    messages,
    onDelta: (c) => { fullText += c; },
  });
  const payload = {
    id: `chatcmpl-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: out?.model || model,
    choices: [{ index: 0, message: { role: 'assistant', content: fullText || out?.text || '' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: Math.ceil((fullText || '').length / 4), total_tokens: Math.ceil((fullText || '').length / 4) },
  };
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

export async function handleAgentMcpRequest(rpc) {
  const { id = 1, method, params = {} } = rpc || {};
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'fossai-agent-api', version: '1.0.0' }, capabilities: { tools: {} } } };
  }
  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: [
          { name: 'fossai.search_messages', description: 'Full-text search local conversations', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
          { name: 'fossai.extract_invoice', description: 'Extract grounded invoice fields with line-range quotes', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
          { name: 'fossai.list_conversations', description: 'List recent local conversations', inputSchema: { type: 'object', properties: { limit: { type: 'number' } } } },
        ],
      },
    };
  }
  if (method === 'tools/call') {
    const { name, arguments: args = {} } = params;
    if (name === 'fossai.list_conversations') {
      const rows = db.prepare('SELECT id, title, updated_at FROM conversations ORDER BY updated_at DESC LIMIT ?').all(Math.min(50, args.limit || 20));
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(rows) }] } };
    }
    if (name === 'fossai.search_messages') {
      const rows = db.prepare('SELECT message_id, conversation_id, content FROM fts_messages WHERE fts_messages MATCH ? LIMIT 20').all(String(args.query || ''));
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(rows) }] } };
    }
    if (name === 'fossai.extract_invoice') {
      const extracted = extractInvoiceFields(String(args.text || ''));
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(extracted) }] } };
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}
