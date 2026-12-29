import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { inferDaemon } from './infer-daemon.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const NATIVE_INFER = join(__dirname, '..', 'fossai-infer');

// Multi-provider streaming LLM client for fossai
// Supports: fossai-infer (native GGUF), Ollama (local), OpenAI, Anthropic, Gemini, Custom OpenAI-compatible, and smart local fallback.

export async function listOllamaModels(baseUrl = 'http://127.0.0.1:11434') {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1800);
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/tags`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return { online: false, models: [] };
    const data = await res.json();
    const models = (data.models || []).map((m) => ({
      id: m.name,
      name: m.name,
      provider: 'ollama',
      size: m.size,
      family: m.details?.family || 'local',
    }));
    return { online: true, models };
  } catch {
    return { online: false, models: [] };
  }
}

export function buildSystemPrompt({ basePrompt, memories = [], toolResults = [], attachments = [], focusMode = 'general', reasoningLevel = 'medium', responseLength = 'balanced' }) {
  const parts = [
    basePrompt || 'You are fossai, a calm, helpful, local-first AI assistant running on Linux. Use clean Markdown formatting.',
  ];
  const focusHints = {
    general: '',
    writing: 'Focus mode: Writing — favor crisp, vivid, well-edited prose with zero filler.',
    code: 'Focus mode: Code — provide idiomatic, bug-free code, call out edge cases, and explain concisely.',
    research: 'Focus mode: Research — separate observations from inferences and cite every source explicitly.',
  };
  const lengthHints = {
    concise: 'Response length: Concise — keep answers tight and scannable.',
    balanced: '',
    detailed: 'Response length: Detailed — provide thorough explanations, examples, and tradeoffs.',
  };
  const reasoningHints = {
    off: '',
    low: 'Reasoning: Keep analysis brief and direct.',
    medium: '',
    high: 'Reasoning: Think carefully through edge cases, constraints, and alternatives before answering.',
  };
  for (const hint of [focusHints[focusMode], lengthHints[responseLength], reasoningHints[reasoningLevel]]) {
    if (hint) parts.push(hint);
  }
  if (memories.length > 0) {
    parts.push('\nRelevant user memories:\n' + memories.map((m) => `- ${m.content}`).join('\n'));
  }
  if (attachments.length > 0) {
    parts.push(
      '\nAttached files:\n' +
        attachments
          .map((f) => `### ${f.name} (${f.mime_type || 'file'})\n${(f.content_text || '').slice(0, 6000)}`)
          .join('\n\n')
    );
  }
  if (toolResults.length > 0) {
    parts.push(
      '\nLive tool results you can cite directly:\n' +
        JSON.stringify(
          toolResults.map((r) => ({
            tool: r.name,
            summary: r.summary,
            data: r.data,
            sources: r.sources,
          })),
          null,
          2
        )
    );
  }
  return parts.join('\n');
}

export async function streamReply({
  settings,
  provider,
  model,
  systemPrompt,
  messages,
  toolResults,
  onDelta,
  signal,
}) {
  // Auto-select best configured provider
  const resolveGgufModel = () => {
    if (model && model !== 'auto' && model.endsWith('.gguf') && existsSync(model)) return model;
    if (settings.defaultModel && settings.defaultModel.endsWith('.gguf') && existsSync(settings.defaultModel)) return settings.defaultModel;
    if (Array.isArray(settings.customGgufPaths)) {
      const hit = settings.customGgufPaths.find((p) => typeof p === 'string' && p.endsWith('.gguf') && existsSync(p));
      if (hit) return hit;
    }
    return '';
  };

  let chosen = provider || settings.defaultProvider || 'auto';
  if (chosen === 'auto') {
    if (settings.openaiApiKey) chosen = 'openai';
    else if (settings.anthropicApiKey) chosen = 'anthropic';
    else if (settings.geminiApiKey) chosen = 'gemini';
    else if (settings.customBaseUrl) chosen = 'custom';
    else if (existsSync(NATIVE_INFER) && resolveGgufModel()) {
      chosen = 'fossai-infer';
    } else {
      const ol = await listOllamaModels(settings.ollamaUrl);
      if (ol.online && ol.models.length > 0) {
        chosen = 'ollama';
        if (!model || model === 'auto') model = ol.models[0].id;
      } else {
        chosen = 'local-fallback';
      }
    }
  }

  try {
    if (chosen === 'openai' && settings.openaiApiKey) {
      return await streamOpenAI({
        baseUrl: settings.openaiBaseUrl || 'https://api.openai.com/v1',
        apiKey: settings.openaiApiKey,
        model: !model || model === 'auto' ? 'gpt-4o-mini' : model,
        systemPrompt,
        messages,
        onDelta,
        signal,
      });
    }
    if (chosen === 'custom' && settings.customBaseUrl) {
      return await streamOpenAI({
        baseUrl: settings.customBaseUrl,
        apiKey: settings.customApiKey || 'local',
        model: !model || model === 'auto' ? settings.customModel || 'default' : model,
        systemPrompt,
        messages,
        onDelta,
        signal,
      });
    }
    if (chosen === 'anthropic' && settings.anthropicApiKey) {
      return await streamAnthropic({
        apiKey: settings.anthropicApiKey,
        model: !model || model === 'auto' ? 'claude-3-5-sonnet-latest' : model,
        systemPrompt,
        messages,
        onDelta,
        signal,
      });
    }
    if (chosen === 'gemini' && settings.geminiApiKey) {
      return await streamGemini({
        apiKey: settings.geminiApiKey,
        model: !model || model === 'auto' ? 'gemini-2.0-flash' : model,
        systemPrompt,
        messages,
        onDelta,
        signal,
      });
    }
    if (chosen === 'fossai-infer' && existsSync(NATIVE_INFER)) {
      const ggufPath = resolveGgufModel();
      if (!ggufPath) throw new Error('No .gguf model loaded. Select one in Settings → Local Models.');
      // Ensure persistent background inference daemon is warm (no cold reload for metadata/KV)
      await inferDaemon.loadModel(ggufPath).catch(() => null);
      const userPrompt = messages[messages.length - 1]?.content || '';
      const maxTokens = settings.responseLength === 'concise' ? 256 : settings.responseLength === 'detailed' ? 2048 : 1024;
      const { stdout } = await execFileAsync(NATIVE_INFER, ['--run-gguf', ggufPath, userPrompt, String(maxTokens)], { timeout: 300000 });
      const parsed = JSON.parse(stdout.trim());
      if (parsed.ok) {
        const cleanText = String(parsed.text || '').replace(/<think>\s*<\/think>\s*/gi, '').trimStart();
        await streamString(cleanText, onDelta, signal);
        return { provider: 'fossai-infer', model: parsed.model || ggufPath.split('/').pop(), text: cleanText, daemon: inferDaemon.status() };
      }
      throw new Error(parsed.error || 'fossai-infer failed');
    }
    if (chosen === 'ollama') {
      return await streamOllama({
        baseUrl: settings.ollamaUrl || 'http://127.0.0.1:11434',
        model: !model || model === 'auto' ? 'llama3.2' : model,
        systemPrompt,
        messages,
        onDelta,
        signal,
      });
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    const notice = `> *Provider "${chosen}" unavailable (${err.message}). Using built-in local response.*\n\n`;
    onDelta(notice);
    const fallback = buildLocalFallback(messages[messages.length - 1]?.content || '', toolResults);
    await streamString(fallback, onDelta, signal);
    return { provider: 'local-fallback', model: 'fossai-local', text: notice + fallback };
  }

  const fallback = buildLocalFallback(messages[messages.length - 1]?.content || '', toolResults);
  await streamString(fallback, onDelta, signal);
  return { provider: 'local-fallback', model: 'fossai-local', text: fallback };
}

async function streamOpenAI({ baseUrl, apiKey, model, systemPrompt, messages, onDelta, signal }) {
  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [{ role: 'system', content: systemPrompt }, ...messages.map((m) => ({ role: m.role, content: m.content }))],
    }),
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload);
        const delta = json.choices?.[0]?.delta?.content;
        if (delta) {
          text += delta;
          onDelta(delta);
        }
      } catch {}
    }
  }
  return { provider: 'openai', model, text };
}

async function streamOllama({ baseUrl, model, systemPrompt, messages, onDelta, signal }) {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [{ role: 'system', content: systemPrompt }, ...messages.map((m) => ({ role: m.role, content: m.content }))],
    }),
    signal,
  });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const json = JSON.parse(line);
        const delta = json.message?.content;
        if (delta) {
          text += delta;
          onDelta(delta);
        }
      } catch {}
    }
  }
  return { provider: 'ollama', model, text };
}

async function streamAnthropic({ apiKey, model, systemPrompt, messages, onDelta, signal }) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 2048,
      stream: true,
      system: systemPrompt,
      messages: messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
    }),
    signal,
  });
  if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      try {
        const json = JSON.parse(trimmed.slice(5).trim());
        const delta = json.delta?.text;
        if (delta) {
          text += delta;
          onDelta(delta);
        }
      } catch {}
    }
  }
  return { provider: 'anthropic', model, text };
}

async function streamGemini({ apiKey, model, systemPrompt, messages, onDelta, signal }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    }),
    signal,
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      try {
        const json = JSON.parse(trimmed.slice(5).trim());
        const delta = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (delta) {
          text += delta;
          onDelta(delta);
        }
      } catch {}
    }
  }
  return { provider: 'gemini', model, text };
}

function buildLocalFallback(prompt, toolResults = []) {
  const parts = [];
  const chess = toolResults.find((t) => t.name === 'chess');
  if (chess) {
    parts.push("I've opened an **interactive Chess board** below — White to move! Click any piece to see legal moves and start playing.");
  }
  const calc = toolResults.find((t) => t.name === 'calculator' && t.ok);
  if (calc) {
    parts.push(`The result of \`${calc.data.expression}\` is **${calc.data.result}**.`);
  }
  const wx = toolResults.find((t) => t.name === 'weather' && t.ok);
  if (wx) {
    parts.push(
      `### Weather in ${wx.data.location}\n\n` +
        `| Metric | Value |\n| --- | --- |\n` +
        `| Temperature | **${wx.data.tempC}°C** (feels like ${wx.data.feelsLikeC}°C) |\n` +
        `| Humidity | ${wx.data.humidity}% |\n` +
        `| Wind | ${wx.data.windKmh} km/h |\n\n` +
        `*Live data from Open-Meteo.*`
    );
  }
  const cr = toolResults.find((t) => t.name === 'crypto' && t.ok);
  if (cr) {
    const chg = typeof cr.data.usd_24h_change === 'number' ? cr.data.usd_24h_change.toFixed(2) : '0.00';
    parts.push(
      `### ${cr.data.id.toUpperCase()} Market Price\n\n` +
        `- **USD:** $${Number(cr.data.usd).toLocaleString()}\n` +
        `- **EUR:** €${Number(cr.data.eur).toLocaleString()}\n` +
        `- **INR:** ₹${Number(cr.data.inr).toLocaleString()}\n` +
        `- **24h Change:** ${Number(chg) >= 0 ? '+' : ''}${chg}%`
    );
  }
  const web = toolResults.find((t) => (t.name === 'web_search' || t.name === 'wikipedia') && t.ok && t.sources?.length);
  if (web) {
    parts.push(`Here is what I found for your query:\n\n` + web.sources.slice(0, 4).map((s) => `- **[${s.title}](${s.url})** — ${s.snippet || s.domain}`).join('\n'));
  }
  const fetched = toolResults.find((t) => t.name === 'web_fetch' && t.ok);
  if (fetched) {
    parts.push(`### Page Excerpt (${fetched.label})\n\n${fetched.data.text.slice(0, 900)}${fetched.data.text.length > 900 ? '…' : ''}`);
  }
  if (parts.length === 0) {
    parts.push(
      `I received: *“${prompt.trim().slice(0, 220)}”*\n\n` +
        `I’m currently running in **local built-in mode** (no API key or running Ollama model detected yet). You can still try these live features right now:\n\n` +
        `- **Play chess:** type \`play chess\` or use \`/chess\`\n` +
        `- **Live weather:** \`weather in Tokyo\`\n` +
        `- **Live crypto prices:** \`price of bitcoin\`\n` +
        `- **Web & Wikipedia lookup:** \`search Linux kernel\`\n` +
        `- **Instant math:** \`(42 * 18) / 3\`\n` +
        `- **Full LLMs:** open **Settings → Models** to connect **Ollama**, **OpenAI**, **Anthropic**, **Gemini**, or any OpenAI-compatible server.`
    );
  }
  return parts.join('\n\n');
}

async function streamString(text, onDelta, signal) {
  const tokens = text.match(/\S+\s*/g) || [text];
  for (const tok of tokens) {
    if (signal?.aborted) break;
    onDelta(tok);
    await new Promise((r) => setTimeout(r, 14));
  }
}
