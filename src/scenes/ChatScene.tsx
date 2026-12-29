import { useEffect, useRef, useState } from 'react';
import { Copy, Check, ThumbsUp, ThumbsDown, RotateCcw, Volume2, CloudSun, Coins, Gamepad2, Globe, ExternalLink } from 'lucide-react';
import { ThinkingGlyph } from '../components/ThinkingGlyph';
import { MarkdownView } from '../components/MarkdownView';
import { ToolActivity } from '../components/ToolActivity';
import { ChessCard } from '../components/ChessCard';
import { Composer } from '../components/Composer';
import type { Agent, Attachment, Message, Skill, ToolResult } from '../types';

export function ChatScene({
  messages,
  streaming,
  streamText,
  streamTools,
  pendingToolLabel,
  draft,
  onDraftChange,
  onSend,
  onStop,
  webSearch,
  onToggleWeb,
  onOpenDictation,
  skills,
  attachments,
  onAddAttachments,
  onRemoveAttachment,
  agents,
  activeAgentId,
  onSelectAgent,
  onFeedback,
  onRegenerate,
  selectedModel,
  onSelectModel,
  ollamaModels,
}: {
  messages: Message[];
  streaming: boolean;
  streamText: string;
  streamTools: ToolResult[];
  pendingToolLabel: string | null;
  draft: string;
  onDraftChange: (v: string) => void;
  onSend: (override?: string) => void;
  onStop: () => void;
  webSearch: boolean;
  onToggleWeb: () => void;
  onOpenDictation: () => void;
  skills: Skill[];
  attachments: Attachment[];
  onAddAttachments: (files: Attachment[]) => void;
  onRemoveAttachment: (id: string) => void;
  agents: Agent[];
  activeAgentId: string;
  onSelectAgent: (id: string) => void;
  onFeedback: (id: string, fb: 'up' | 'down') => void;
  onRegenerate?: () => void;
  selectedModel: string;
  onSelectModel: (m: string) => void;
  ollamaModels: Array<{ id: string; name: string }>;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, streamText, streamTools.length]);

  const starters = [
    { icon: CloudSun, title: 'Live weather', desc: 'Check Tokyo forecast via Open-Meteo', prompt: 'weather in Tokyo' },
    { icon: Coins, title: 'Market pulse', desc: 'Fetch live Bitcoin price & 24h change', prompt: 'price of bitcoin' },
    { icon: Globe, title: 'Search the web', desc: 'Look up Linux kernel news & citations', prompt: 'search Linux kernel' },
    { icon: Gamepad2, title: 'Play Chess', desc: 'Open an interactive board in chat', prompt: 'play chess' },
  ];

  const isEmpty = messages.length === 0 && !streaming;

  return (
    <>
      <div className="topbar">
        <div className="topbar-left">
          <select
            className="pill-btn"
            value={activeAgentId}
            onChange={(e) => onSelectAgent(e.target.value)}
            aria-label="Select agent"
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </div>
        <div className="topbar-right">
          <select
            className="pill-btn"
            value={selectedModel}
            onChange={(e) => onSelectModel(e.target.value)}
            aria-label="Select model"
          >
            <option value="auto">Auto</option>
            <option value="gpt-4o-mini">gpt-4o-mini</option>
            <option value="gpt-4o">gpt-4o</option>
            <option value="claude-3-5-sonnet-latest">claude-3.5-sonnet</option>
            <option value="gemini-2.0-flash">gemini-2.0-flash</option>
            {ollamaModels.map((m) => (
              <option key={m.id} value={m.id}>ollama: {m.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="chat-scroll" ref={scrollRef}>
        <div className="chat-inner">
          {isEmpty ? (
            <div className="empty-greeting">
              <ThinkingGlyph large />
              <h1 className="empty-heading">
                What should we <strong>build</strong> today?
              </h1>
              <p className="empty-sub">
                Private, local-first AI on Linux with live web tools, persistent memory, and full multimodal studios.
              </p>
              <div className="starter-grid">
                {starters.map((s) => {
                  const Icon = s.icon;
                  return (
                    <button key={s.title} className="starter-card" onClick={() => onSend(s.prompt)}>
                      <span className="starter-card-icon"><Icon size={16} /></span>
                      <span>
                        <div className="starter-card-title">{s.title}</div>
                        <div className="starter-card-desc">{s.desc}</div>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <>
              {messages.map((m) =>
                m.role === 'user' ? (
                  <div key={m.id} className="msg-row user">
                    <div className="msg-user-bubble">{m.content}</div>
                  </div>
                ) : (
                  <div key={m.id} className="msg-row">
                    <div className="msg-assistant">
                      <div className="msg-assistant-head">
                        <span>fossai</span>
                        {(m.model || m.meta?.model) && <span className="msg-model-tag">{m.model || m.meta?.model}</span>}
                      </div>
                      {m.meta?.tools && m.meta.tools.length > 0 && <ToolActivity tools={m.meta.tools} />}
                      <MarkdownView content={m.content} />
                      {m.meta?.widget === 'chess' && <ChessCard />}
                      {m.meta?.sources && m.meta.sources.length > 0 && (
                        <div className="source-chips">
                          {m.meta.sources.slice(0, 5).map((s, si) => (
                            <a key={si} className="source-chip" href={s.url} target="_blank" rel="noreferrer">
                              <ExternalLink size={11} />
                              <span>{s.domain || s.title}</span>
                            </a>
                          ))}
                        </div>
                      )}
                      <div className="msg-actions">
                        <button
                          className="row-mini-btn"
                          onClick={() => {
                            navigator.clipboard.writeText(m.content);
                            setCopiedId(m.id);
                            setTimeout(() => setCopiedId(null), 1200);
                          }}
                          title="Copy"
                        >
                          {copiedId === m.id ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                        <button
                          className="row-mini-btn"
                          style={m.feedback === 'up' ? { color: 'var(--loci-status-green)' } : undefined}
                          onClick={() => onFeedback(m.id, 'up')}
                          title="Good reply"
                        >
                          <ThumbsUp size={13} />
                        </button>
                        <button
                          className="row-mini-btn"
                          style={m.feedback === 'down' ? { color: 'var(--loci-danger)' } : undefined}
                          onClick={() => onFeedback(m.id, 'down')}
                          title="Needs work"
                        >
                          <ThumbsDown size={13} />
                        </button>
                        <button
                          className="row-mini-btn"
                          onClick={async () => {
                            try {
                              const r = await fetch('/api/tts/speak', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ text: m.content }),
                              });
                              const d = await r.json();
                              if (d.dataUrl) {
                                new Audio(d.dataUrl).play().catch(() => {});
                              } else if (d.useWebSpeech && 'speechSynthesis' in window) {
                                const u = new SpeechSynthesisUtterance(m.content);
                                window.speechSynthesis.speak(u);
                              }
                            } catch {}
                          }}
                          title="Read aloud (TTS)"
                        >
                          <Volume2 size={13} />
                        </button>
                        {onRegenerate && (
                          <button className="row-mini-btn" onClick={onRegenerate} title="Regenerate response">
                            <RotateCcw size={13} />
                          </button>
                        )}
                        {m.meta?.stats && (
                          <span className="msg-stats" title="Inference stats">
                            {m.meta.stats.completionTokens != null && `${m.meta.stats.completionTokens} tok`}
                            {m.meta.stats.tokPerSec != null && ` · ${m.meta.stats.tokPerSec} tok/s`}
                            {m.meta.stats.durationMs != null && ` · ${(m.meta.stats.durationMs / 1000).toFixed(1)}s`}
                            {m.meta.provider && ` · ${m.meta.provider}`}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )
              )}

              {streaming && (
                <div className="msg-row">
                  <div className="msg-assistant">
                    <div className="msg-assistant-head">
                      <ThinkingGlyph />
                      <span>fossai is thinking…</span>
                    </div>
                    <ToolActivity tools={streamTools} pendingLabel={pendingToolLabel} />
                    {streamText && <MarkdownView content={streamText} />}
                    {streamTools.some((t) => t.widget === 'chess') && <ChessCard />}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <Composer
        value={draft}
        onChange={onDraftChange}
        onSend={() => onSend()}
        onStop={onStop}
        streaming={streaming}
        webSearch={webSearch}
        onToggleWeb={onToggleWeb}
        onOpenDictation={onOpenDictation}
        skills={skills}
        attachments={attachments}
        onAddAttachments={onAddAttachments}
        onRemoveAttachment={onRemoveAttachment}
      />
    </>
  );
}
