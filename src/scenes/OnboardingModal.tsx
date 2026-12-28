import { useState } from 'react';
import { ArrowRight, Check, Cpu, Shield, Sparkles, X } from 'lucide-react';
import { ThinkingGlyph } from '../components/ThinkingGlyph';

export function OnboardingModal({
  open,
  onClose,
  onOpenModels,
}: {
  open: boolean;
  onClose: () => void;
  onOpenModels: () => void;
}) {
  const [step, setStep] = useState(0);
  if (!open) return null;

  const steps = [
    {
      title: 'Welcome to fossai',
      subtitle: 'Your private, local-first AI workspace on Linux — built on native GTK3 + WebKitGTK.',
      icon: Sparkles,
      body: 'Chat, generate images, manage mail, record & transcribe audio, build slide decks, and invoke live tools from one calm workspace.',
    },
    {
      title: 'Private by default',
      subtitle: 'SQLite + FTS5 + local semantic memory on your machine.',
      icon: Shield,
      body: 'Zero telemetry or forced cloud accounts. Every conversation, memory, recording, and slide deck stays inside your local data directory.',
    },
    {
      title: 'Choose your AI engine',
      subtitle: 'Connect Ollama locally or add OpenAI, Anthropic, or Gemini keys.',
      icon: Cpu,
      body: 'You can pull and delete local Ollama models and search the live HuggingFace GGUF catalog right from Settings → Model Manager.',
    },
  ];

  const cur = steps[step];
  const Icon = cur.icon;

  return (
    <div className="modal-scrim" onClick={onClose}>
      <div
        className="palette-sheet"
        style={{ width: 'min(520px, 92vw)', padding: 28, gap: 18, alignItems: 'center', textAlign: 'center' }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Onboarding"
      >
        <button className="icon-btn" style={{ position: 'absolute', top: 14, right: 14 }} onClick={onClose} title="Close">
          <X size={16} />
        </button>

        {step === 0 ? (
          <ThinkingGlyph large />
        ) : (
          <span
            style={{
              width: 56,
              height: 56,
              borderRadius: 16,
              background: 'var(--loci-highlight)',
              color: 'var(--loci-accent)',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <Icon size={26} />
          </span>
        )}

        <div>
          <h2 style={{ margin: '0 0 6px', fontSize: 24, letterSpacing: '-0.02em' }}>{cur.title}</h2>
          <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--loci-accent)' }}>{cur.subtitle}</div>
          <p style={{ margin: '12px 0 0', fontSize: 13.5, color: 'var(--loci-text-secondary)', lineHeight: 1.6 }}>
            {cur.body}
          </p>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          {steps.map((_, i) => (
            <span
              key={i}
              style={{
                width: i === step ? 22 : 7,
                height: 7,
                borderRadius: 999,
                background: i === step ? 'var(--loci-accent)' : 'var(--loci-separator-strong)',
                transition: 'all 200ms var(--loci-ease)',
              }}
            />
          ))}
        </div>

        <div style={{ display: 'flex', gap: 10, width: '100%', justifyContent: 'center' }}>
          {step < steps.length - 1 ? (
            <button className="pill-btn primary" onClick={() => setStep((s) => s + 1)}>
              Next <ArrowRight size={14} />
            </button>
          ) : (
            <>
              <button className="pill-btn" onClick={() => { onClose(); onOpenModels(); }}>
                Open Model Manager
              </button>
              <button className="pill-btn primary" onClick={onClose}>
                <Check size={14} /> Get started
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
