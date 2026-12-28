import { useEffect, useRef, useState } from 'react';
import { Square, CornerDownLeft, X } from 'lucide-react';

export function DictationPill({
  open,
  onClose,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  onInsert: (text: string) => void;
}) {
  const [transcript, setTranscript] = useState('');
  const [listening, setListening] = useState(false);
  const recRef = useRef<any>(null);

  useEffect(() => {
    if (!open) {
      recRef.current?.stop?.();
      setListening(false);
      return;
    }
    setTranscript('');
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SR) {
      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';
      rec.onresult = (e: any) => {
        let text = '';
        for (let i = 0; i < e.results.length; i++) {
          text += e.results[i][0].transcript;
        }
        setTranscript(text);
      };
      rec.onend = () => setListening(false);
      try {
        rec.start();
        recRef.current = rec;
        setListening(true);
      } catch {
        setListening(false);
      }
    }
    return () => {
      try {
        recRef.current?.stop?.();
      } catch {}
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="dictation-pill" role="dialog" aria-label="Voice dictation">
      <div className="voice-orb" aria-hidden="true">
        <span className="voice-spot s1" />
        <span className="voice-spot s2" />
        <span className="voice-spot s3" />
        <span className="voice-spot s4" />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11.5, color: 'rgba(245,244,241,0.68)', fontWeight: 500 }}>
          {listening ? 'Listening… speak naturally' : 'Dictation ready (type or enable mic)'}
        </div>
        <input
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          placeholder="Your spoken text will appear here…"
          style={{
            width: '100%',
            background: 'transparent',
            border: 0,
            outline: 'none',
            color: '#F5F4F1',
            fontSize: 13.5,
            padding: '2px 0 0',
          }}
        />
      </div>
      <button
        className="icon-btn"
        style={{ color: '#F5F4F1', background: 'rgba(255,255,255,0.12)' }}
        onClick={() => {
          recRef.current?.stop?.();
          setListening(false);
          if (transcript.trim()) onInsert(transcript.trim());
          onClose();
        }}
        title="Insert transcript"
      >
        {listening ? <Square size={13} /> : <CornerDownLeft size={14} />}
      </button>
      <button className="icon-btn" style={{ color: 'rgba(245,244,241,0.72)' }} onClick={onClose} title="Close">
        <X size={15} />
      </button>
    </div>
  );
}
