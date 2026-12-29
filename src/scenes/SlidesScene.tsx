import { useEffect, useState } from 'react';
import { Plus, Download, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { Slide, SlideDeck } from '../types';

export function SlidesScene({ onToast }: { onToast: (msg: string) => void }) {
  const [decks, setDecks] = useState<SlideDeck[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [slides, setSlides] = useState<Slide[]>([]);
  const [slideIdx, setSlideIdx] = useState(0);
  const [theme, setTheme] = useState('warm-paper');

  useEffect(() => {
    api.listSlides().then((rows) => {
      setDecks(rows);
      if (rows[0]) {
        setActiveId(rows[0].id);
        setTheme(rows[0].theme || 'warm-paper');
        try { setSlides(JSON.parse(rows[0].slides_json)); } catch { setSlides([]); }
      }
    }).catch(() => {});
  }, []);

  const current = slides[slideIdx];
  const deck = decks.find((d) => d.id === activeId);

  async function saveSlides(next: Slide[], nextTheme = theme) {
    setSlides(next);
    if (!activeId) return;
    await api.patchDeck(activeId, { slides: next, theme: nextTheme });
  }

  function exportHtml() {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${deck?.title || 'Slides'}</title><style>body{margin:0;font-family:Inter,system-ui,sans-serif;background:#17181D;color:#F1ECE1}section{min-height:100vh;padding:64px 96px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;border-bottom:1px solid #333}h1{font-size:48px;margin:0 0 12px}p{font-size:22px;opacity:.75}ul{font-size:22px;line-height:1.7}</style></head><body>${slides.map((s) => `<section><h1>${s.title}</h1><p>${s.subtitle || ''}</p><ul>${s.bullets.map((b) => `<li>${b}</li>`).join('')}</ul></section>`).join('')}</body></html>`;
    const blob = new Blob([html], { type: 'text/html' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(deck?.title || 'fossai-slides').toLowerCase().replace(/\s+/g, '-')}.html`;
    a.click();
    onToast('Exported slides as HTML');
  }

  return (
    <>
      <div className="topbar">
        <div className="topbar-left">
          <span className="topbar-title">Slides — {deck?.title || 'Workspace'}</span>
        </div>
        <div className="topbar-right">
          <select className="pill-btn" value={theme} onChange={(e) => { setTheme(e.target.value); saveSlides(slides, e.target.value); }}>
            <option value="warm-paper">Warm Paper</option>
            <option value="obsidian">Obsidian</option>
            <option value="lavender">Lavender</option>
          </select>
          <button
            className="pill-btn"
            onClick={() => {
              const next = [...slides, { id: `s-${Date.now()}`, title: 'New Slide', subtitle: 'Add your subtitle', bullets: ['First key point', 'Second key point'] }];
              saveSlides(next);
              setSlideIdx(next.length - 1);
            }}
          >
            <Plus size={14} />
            <span>Add Slide</span>
          </button>
          <button className="pill-btn primary" onClick={exportHtml}>
            <Download size={14} />
            <span>Export HTML</span>
          </button>
          <button
            className="pill-btn"
            onClick={async () => {
              const r = await fetch('/api/slides/export-pdf', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title: 'fossai Slides', slides }),
              });
              const blob = await r.blob();
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = 'fossai-slides.pdf';
              a.click();
              URL.revokeObjectURL(a.href);
              onToast('Exported slides as PDF');
            }}
          >
            <Download size={14} />
            <span>Export PDF</span>
          </button>
        </div>
      </div>

      <div className="slides-layout">
        <div style={{ borderRight: '1px solid var(--loci-separator)', padding: 12, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {slides.map((s, i) => (
            <button
              key={s.id}
              className="card"
              style={{
                textAlign: 'left',
                padding: '10px 12px',
                borderColor: i === slideIdx ? 'var(--loci-accent)' : undefined,
                background: i === slideIdx ? 'var(--loci-highlight)' : undefined,
              }}
              onClick={() => setSlideIdx(i)}
            >
              <div style={{ fontSize: 11, color: 'var(--loci-text-tertiary)' }}>Slide {i + 1}</div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{s.title}</div>
            </button>
          ))}
        </div>

        <div style={{ overflowY: 'auto', padding: 28, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20 }}>
          {current && (
            <>
              <div className={`slide-stage ${theme}`}>
                <h1 style={{ margin: '0 0 10px', fontSize: 36, letterSpacing: '-0.02em' }}>{current.title}</h1>
                {current.subtitle && <p style={{ margin: '0 0 22px', fontSize: 18, opacity: 0.78 }}>{current.subtitle}</p>}
                <ul style={{ margin: 0, paddingLeft: 24, fontSize: 18, lineHeight: 1.75 }}>
                  {current.bullets.map((b, bi) => <li key={bi}>{b}</li>)}
                </ul>
              </div>

              <div className="card" style={{ width: 'min(820px, 100%)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 13 }}>Edit Slide {slideIdx + 1}</strong>
                  {slides.length > 1 && (
                    <button
                      className="row-mini-btn"
                      onClick={() => {
                        const next = slides.filter((_, i) => i !== slideIdx);
                        saveSlides(next);
                        setSlideIdx(Math.max(0, slideIdx - 1));
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
                <input
                  className="field-input"
                  value={current.title}
                  onChange={(e) => {
                    const next = slides.map((s, i) => (i === slideIdx ? { ...s, title: e.target.value } : s));
                    saveSlides(next);
                  }}
                />
                <input
                  className="field-input"
                  value={current.subtitle || ''}
                  onChange={(e) => {
                    const next = slides.map((s, i) => (i === slideIdx ? { ...s, subtitle: e.target.value } : s));
                    saveSlides(next);
                  }}
                  placeholder="Subtitle"
                />
                <textarea
                  className="field-textarea"
                  rows={3}
                  value={current.bullets.join('\n')}
                  onChange={(e) => {
                    const next = slides.map((s, i) => (i === slideIdx ? { ...s, bullets: e.target.value.split('\n').filter(Boolean) } : s));
                    saveSlides(next);
                  }}
                  placeholder="One bullet per line"
                />
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
