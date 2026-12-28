import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Globe, Loader2, Calculator, Sparkles, CloudSun, Coins, Gamepad2, ExternalLink } from 'lucide-react';
import type { ToolResult } from '../types';

function toolIcon(name: string) {
  switch (name) {
    case 'web_search':
    case 'wikipedia':
    case 'web_fetch':
      return <Globe size={14} />;
    case 'weather':
      return <CloudSun size={14} />;
    case 'crypto':
      return <Coins size={14} />;
    case 'calculator':
      return <Calculator size={14} />;
    case 'chess':
      return <Gamepad2 size={14} />;
    default:
      return <Sparkles size={14} />;
  }
}

export function ToolActivity({ tools, pendingLabel }: { tools: ToolResult[]; pendingLabel?: string | null }) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  if (!tools.length && !pendingLabel) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {pendingLabel && (
        <div className="tool-card">
          <div className="tool-card-head">
            <Loader2 size={14} style={{ animation: 'loci-web-spin 1s linear infinite', color: 'var(--loci-accent)' }} />
            <span className="tool-card-title">{pendingLabel}</span>
          </div>
        </div>
      )}
      {tools.map((t, i) => {
        const isOpen = openIdx === i;
        return (
          <div key={i} className="tool-card">
            <button
              className="tool-card-head"
              onClick={() => setOpenIdx(isOpen ? null : i)}
              aria-expanded={isOpen}
            >
              {t.ok ? (
                <CheckCircle2 size={14} style={{ color: 'var(--loci-status-green)' }} />
              ) : (
                toolIcon(t.name)
              )}
              <span className="tool-card-title">{t.label}</span>
              {t.summary && <span style={{ color: 'var(--loci-text-tertiary)' }}>· {t.summary}</span>}
              <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--loci-text-tertiary)', fontSize: 11 }}>
                {t.durationMs !== undefined && `${t.durationMs}ms`}
                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
            </button>
            {isOpen && (
              <div className="tool-card-body">
                {t.error && <div style={{ color: 'var(--loci-danger)', marginTop: 8 }}>{t.error}</div>}
                {t.sources && t.sources.length > 0 && (
                  <div className="source-chips">
                    {t.sources.map((s, si) => (
                      <a key={si} className="source-chip" href={s.url} target="_blank" rel="noreferrer" title={s.title}>
                        <ExternalLink size={11} />
                        <span>{s.domain || s.title}</span>
                      </a>
                    ))}
                  </div>
                )}
                {t.data && (
                  <pre style={{ margin: '8px 0 0', fontSize: 11.5, background: 'var(--loci-code-background)', padding: 10, borderRadius: 8, overflowX: 'auto' }}>
                    {JSON.stringify(t.data, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
