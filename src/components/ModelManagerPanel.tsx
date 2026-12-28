import { useEffect, useState } from 'react';
import { Download, Trash2, Search, RefreshCw, ExternalLink } from 'lucide-react';

interface OllamaModel {
  name: string;
  size: number;
  details?: { family?: string; parameter_size?: string; quantization_level?: string };
}

interface HfModel {
  id: string;
  downloads: number;
  likes: number;
  pipeline: string;
}

export function ModelManagerPanel({
  onToast,
  onUpdateSettings,
}: {
  onToast: (msg: string) => void;
  onUpdateSettings?: (patch: Record<string, any>) => void;
}) {
  const [online, setOnline] = useState(false);
  const [installed, setInstalled] = useState<OllamaModel[]>([]);
  const [pullName, setPullName] = useState('llama3.2:1b');
  const [pullStatus, setPullStatus] = useState('');
  const [pullPct, setPullPct] = useState<number | null>(null);
  const [pulling, setPulling] = useState(false);

  const [hfQuery, setHfQuery] = useState('qwen');
  const [hfModels, setHfModels] = useState<HfModel[]>([]);
  const [hfLoading, setHfLoading] = useState(false);
  const [engine, setEngine] = useState<any>(null);
  const [ggufModels, setGgufModels] = useState<any[]>([]);

  const loadOllama = async () => {
    try {
      const r = await fetch('/api/models/ollama');
      const d = await r.json();
      setOnline(Boolean(d.online));
      setInstalled(d.models || []);
    } catch {
      setOnline(false);
    }
  };

  const searchHf = async (q = hfQuery) => {
    setHfLoading(true);
    try {
      const r = await fetch(`/api/models/hf?q=${encodeURIComponent(q)}`);
      const d = await r.json();
      setHfModels(d.models || []);
    } finally {
      setHfLoading(false);
    }
  };

  const loadEngine = async () => {
    try {
      const [st, ms] = await Promise.all([
        fetch('/api/engine/status').then((r) => r.json()),
        fetch('/api/engine/models').then((r) => r.json()),
      ]);
      setEngine(st);
      setGgufModels(ms.models || []);
    } catch {}
  };

  useEffect(() => {
    loadOllama();
    loadEngine();
    searchHf('qwen');
  }, []);

  async function pullModel(name = pullName) {
    if (!name.trim() || pulling) return;
    setPulling(true);
    setPullStatus('Connecting to Ollama…');
    setPullPct(0);
    try {
      const r = await fetch('/api/models/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });
      if (!r.body) throw new Error('No stream');
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const chunks = buf.split('\n\n');
        buf = chunks.pop() || '';
        for (const chunk of chunks) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          try {
            const j = JSON.parse(line.slice(5).trim());
            if (j.error) {
              setPullStatus(`Error: ${j.error}`);
            } else {
              setPullStatus(j.status || 'Downloading…');
              if (j.total && j.completed) {
                setPullPct(Math.round((j.completed / j.total) * 100));
              }
              if (j.done) {
                setPullPct(100);
                onToast(`Pulled ${name}`);
                loadOllama();
              }
            }
          } catch {}
        }
      }
    } catch (err: any) {
      setPullStatus(`Failed: ${err.message}`);
    } finally {
      setPulling(false);
    }
  }

  async function deleteModel(name: string) {
    const r = await fetch(`/api/models/ollama/${encodeURIComponent(name)}`, { method: 'DELETE' });
    if (r.ok) {
      onToast(`Removed ${name}`);
      loadOllama();
    }
  }

  const fmtSize = (b: number) => (b ? `${(b / 1e9).toFixed(2)} GB` : '—');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div>
            <strong>Native GGUF Engine</strong>
            <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)' }}>
              Runtime: <strong>{engine?.backend || 'checking…'}</strong> · GPU: {engine?.gpu?.cuda ? 'CUDA' : ''}{engine?.gpu?.vulkan ? ' Vulkan' : ''}{!engine?.gpu?.cuda && !engine?.gpu?.vulkan ? 'CPU' : ''}
              {engine?.activeModel ? (
                <> · Active: <strong>{String(engine.activeModel).split('/').pop()}</strong>{engine.activePort ? ` (:${engine.activePort})` : ''}</>
              ) : engine?.running && engine?.activePort ? (
                ` · Running on :${engine.activePort}`
              ) : ''}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button
              className="pill-btn"
              onClick={async () => {
                const r = await fetch('/api/engine/pick-file', { method: 'POST' });
                const d = await r.json();
                if (d.ok && d.path) {
                  const s = await fetch('/api/engine/start', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: d.path }),
                  }).then((x) => x.json());
                  if (s.ok) {
                    if (s.backend === 'fossai-infer') {
                      onUpdateSettings?.({ defaultProvider: 'fossai-infer', defaultModel: s.model || d.path });
                    } else if (s.url) {
                      onUpdateSettings?.({ customBaseUrl: s.url });
                    }
                    onToast(`Loaded ${d.path.split('/').pop()} via ${s.backend || 'engine'}`);
                  } else {
                    onToast(s.error || 'Failed to load model');
                  }
                  loadEngine();
                }
              }}
            >
              Browse .gguf
            </button>
            <button className="icon-btn" onClick={loadEngine} title="Refresh GGUF scan"><RefreshCw size={14} /></button>
          </div>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--loci-text-tertiary)', marginBottom: 8 }}>
          Drop <code>.gguf</code> models into <code>{engine?.modelsDir || '~/.local/share/fossai/models'}</code> — parsed natively via clean-room GGUF v2/v3 header reader.
        </div>
        {ggufModels.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--loci-text-tertiary)' }}>No local `.gguf` files detected yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {ggufModels.map((m) => {
              const isActive = engine?.activeModel === m.path;
              return (
              <div key={m.path} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 9, background: 'var(--loci-bg-input)', border: isActive ? '1px solid var(--loci-accent)' : '1px solid transparent', fontSize: 12 }}>
                <div>
                  <strong>{m.name}</strong>
                  {isActive && (
                    <span style={{ marginLeft: 8, padding: '1px 6px', borderRadius: 999, background: 'var(--loci-accent)', color: '#fff', fontSize: 10.5, fontWeight: 600 }}>
                      Active
                    </span>
                  )}
                  <span style={{ marginLeft: 8, color: 'var(--loci-text-tertiary)' }}>
                    {m.architecture} · GGUF v{m.version} · {m.quantization} · {m.tensorCount} tensors
                  </span>
                </div>
                <button
                  className={isActive ? 'pill-btn primary' : 'pill-btn'}
                  onClick={async () => {
                    const r = await fetch('/api/engine/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: m.path }) });
                    const d = await r.json();
                    if (d.ok) {
                      if (d.backend === 'fossai-infer') {
                        onUpdateSettings?.({ defaultProvider: 'fossai-infer', defaultModel: d.model || m.path });
                      } else if (d.url) {
                        onUpdateSettings?.({ customBaseUrl: d.url });
                      }
                      onToast(d.backend === 'fossai-infer' ? `Loaded ${m.name} via native fossai-infer` : `Started ${m.name} on :${d.port}`);
                    } else {
                      onToast(d.error || 'Failed to load model');
                    }
                    loadEngine();
                  }}
                >
                  {isActive ? 'Loaded' : 'Load'}
                </button>
              </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <strong>Local Ollama Engine</strong>
            <div style={{ fontSize: 12, color: online ? 'var(--loci-status-green)' : 'var(--loci-danger)' }}>
              {online ? `Connected · ${installed.length} model${installed.length === 1 ? '' : 's'} installed` : 'Offline — start Ollama to manage local models'}
            </div>
          </div>
          <button className="icon-btn" onClick={loadOllama} title="Refresh"><RefreshCw size={14} /></button>
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <input
            className="field-input"
            value={pullName}
            onChange={(e) => setPullName(e.target.value)}
            placeholder="e.g. llama3.2:1b, qwen2.5:3b, gemma3:4b"
          />
          <button className="pill-btn primary" disabled={pulling || !online} onClick={() => pullModel()}>
            <Download size={14} /> {pulling ? 'Pulling…' : 'Pull'}
          </button>
        </div>

        {pullStatus && (
          <div style={{ fontSize: 12, color: 'var(--loci-text-secondary)', marginBottom: 10 }}>
            <div>{pullStatus}{pullPct !== null ? ` (${pullPct}%)` : ''}</div>
            {pullPct !== null && (
              <div style={{ height: 6, borderRadius: 999, background: 'var(--loci-bg-input)', overflow: 'hidden', marginTop: 4 }}>
                <div style={{ width: `${pullPct}%`, height: '100%', background: 'var(--loci-accent)', transition: 'width 180ms ease' }} />
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {installed.map((m) => (
            <div
              key={m.name}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 10px',
                borderRadius: 9,
                background: 'var(--loci-bg-input)',
                fontSize: 12.5,
              }}
            >
              <div>
                <strong>{m.name}</strong>
                <span style={{ marginLeft: 8, color: 'var(--loci-text-tertiary)' }}>
                  {fmtSize(m.size)} {m.details?.parameter_size ? `· ${m.details.parameter_size}` : ''} {m.details?.quantization_level ? `· ${m.details.quantization_level}` : ''}
                </span>
              </div>
              <button className="row-mini-btn" onClick={() => deleteModel(m.name)} title="Delete model">
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <strong style={{ display: 'block', marginBottom: 8 }}>HuggingFace GGUF Catalog</strong>
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <input
            className="field-input"
            value={hfQuery}
            onChange={(e) => setHfQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && searchHf()}
            placeholder="Search HuggingFace GGUF models…"
          />
          <button className="pill-btn" onClick={() => searchHf()} disabled={hfLoading}>
            <Search size={14} /> {hfLoading ? 'Searching…' : 'Search'}
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
          {hfModels.map((m) => (
            <div
              key={m.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '7px 10px',
                borderRadius: 8,
                background: 'var(--loci-bg-input)',
                fontSize: 12,
              }}
            >
              <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <strong>{m.id}</strong>
                <span style={{ marginLeft: 8, color: 'var(--loci-text-tertiary)' }}>
                  {m.downloads.toLocaleString()} downloads
                </span>
              </div>
              <a
                className="row-mini-btn"
                href={`https://huggingface.co/${m.id}`}
                target="_blank"
                rel="noreferrer"
                title="Open on HuggingFace"
              >
                <ExternalLink size={12} />
              </a>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
