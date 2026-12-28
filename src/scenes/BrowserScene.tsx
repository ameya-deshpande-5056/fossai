import { useState } from 'react';
import { Globe, ArrowRight, ExternalLink } from 'lucide-react';

export function BrowserScene() {
  const [urlInput, setUrlInput] = useState('https://en.wikipedia.org/wiki/Linux');
  const [activeUrl, setActiveUrl] = useState('https://en.wikipedia.org/wiki/Linux');

  function go() {
    let u = urlInput.trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    setUrlInput(u);
    setActiveUrl(u);
  }

  return (
    <>
      <div className="topbar">
        <div className="topbar-left" style={{ flex: 1 }}>
          <Globe size={16} style={{ color: 'var(--loci-accent)' }} />
          <input
            className="field-input"
            style={{ maxWidth: 560, padding: '6px 12px' }}
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && go()}
          />
          <button className="pill-btn primary" onClick={go}>
            <ArrowRight size={14} />
          </button>
        </div>
        <div className="topbar-right">
          <a className="pill-btn" href={activeUrl} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
            <ExternalLink size={13} />
            <span>Open external</span>
          </a>
        </div>
      </div>
      <div style={{ flex: 1, background: '#fff', position: 'relative' }}>
        <iframe
          src={activeUrl}
          title="fossai browser stage"
          style={{ width: '100%', height: '100%', border: 0 }}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
        />
      </div>
    </>
  );
}
