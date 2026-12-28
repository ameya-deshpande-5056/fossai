import { useEffect, useState } from 'react';
import { Sparkles, Trash2, Download, X } from 'lucide-react';
import { api } from '../api';
import type { GeneratedImage } from '../types';

export function ImagesScene({ onToast }: { onToast: (msg: string) => void }) {
  const [images, setImages] = useState<GeneratedImage[]>([]);
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState('Editorial');
  const [aspect, setAspect] = useState('1:1');
  const [loading, setLoading] = useState(false);
  const [viewer, setViewer] = useState<GeneratedImage | null>(null);

  useEffect(() => {
    api.listImages().then(setImages).catch(() => {});
  }, []);

  async function generate() {
    if (!prompt.trim() || loading) return;
    setLoading(true);
    try {
      const img = await api.generateImage({ prompt: prompt.trim(), style, aspect });
      setImages((prev) => [img, ...prev]);
      setPrompt('');
      onToast('Image generated');
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className="topbar">
        <div className="topbar-left">
          <span className="topbar-title">Images Studio</span>
        </div>
        <div className="topbar-right">
          <select className="pill-btn" value={style} onChange={(e) => setStyle(e.target.value)}>
            <option>Editorial</option>
            <option>Minimalist</option>
            <option>Cinematic</option>
            <option>Abstract</option>
            <option>Paper Collage</option>
          </select>
          <select className="pill-btn" value={aspect} onChange={(e) => setAspect(e.target.value)}>
            <option value="1:1">1:1</option>
            <option value="16:9">16:9</option>
            <option value="4:3">4:3</option>
            <option value="9:16">9:16</option>
          </select>
        </div>
      </div>

      <div className="studio-body">
        <div className="card" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <input
            className="field-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && generate()}
            placeholder="Describe the image you want to create…"
          />
          <button className="pill-btn primary" onClick={generate} disabled={loading || !prompt.trim()}>
            <Sparkles size={14} />
            <span>{loading ? 'Generating…' : 'Generate'}</span>
          </button>
        </div>

        <div className="studio-grid">
          {loading && (
            <div
              className="card"
              style={{
                aspectRatio: '1',
                background: 'linear-gradient(90deg, var(--loci-bg-input) 25%, var(--loci-bg-card) 50%, var(--loci-bg-input) 75%)',
                backgroundSize: '200% 100%',
                animation: 'loci-itile-shimmer 1.4s infinite linear',
              }}
            />
          )}
          {images.map((img) => (
            <div key={img.id} className="card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <img
                src={img.data_url}
                alt={img.prompt}
                onClick={() => setViewer(img)}
                style={{ width: '100%', borderRadius: 10, cursor: 'zoom-in', display: 'block' }}
              />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <div style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{img.prompt}</div>
                <div style={{ display: 'flex', gap: 2 }}>
                  <a className="row-mini-btn" href={img.data_url} download={`fossai-${img.id.slice(0, 6)}.svg`} title="Download">
                    <Download size={13} />
                  </a>
                  <button
                    className="row-mini-btn"
                    onClick={async () => {
                      await api.deleteImage(img.id);
                      setImages((p) => p.filter((x) => x.id !== img.id));
                    }}
                    title="Delete"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
        {images.length === 0 && !loading && (
          <div style={{ textAlign: 'center', color: 'var(--loci-text-tertiary)', marginTop: 60 }}>
            Generate your first artwork above — works locally out of the box or with OpenAI DALL·E 3 configured in Settings.
          </div>
        )}
      </div>

      {viewer && (
        <div className="modal-scrim" onClick={() => setViewer(null)}>
          <div style={{ maxWidth: '88vw', maxHeight: '88vh', position: 'relative' }} onClick={(e) => e.stopPropagation()}>
            <button
              className="icon-btn"
              style={{ position: 'absolute', top: 10, right: 10, background: 'rgba(0,0,0,0.55)', color: '#fff' }}
              onClick={() => setViewer(null)}
            >
              <X size={16} />
            </button>
            <img src={viewer.data_url} alt={viewer.prompt} style={{ maxWidth: '88vw', maxHeight: '84vh', borderRadius: 14, display: 'block' }} />
          </div>
        </div>
      )}
    </>
  );
}
