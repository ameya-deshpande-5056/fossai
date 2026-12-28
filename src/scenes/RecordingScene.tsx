import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Trash2, Upload } from 'lucide-react';
import { api } from '../api';
import type { Recording } from '../types';

export function RecordingScene({ onToast }: { onToast: (msg: string) => void }) {
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [title, setTitle] = useState('');
  const [transcript, setTranscript] = useState('');
  const timerRef = useRef<any>(null);
  const srRef = useRef<any>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function handleAudioUpload(file: File | undefined) {
    if (!file) return;
    onToast(`Processing ${file.name}…`);
    const dataUrl = await new Promise<string>((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.readAsDataURL(file);
    });
    try {
      const r = await fetch('/api/audio/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: file.name, data_url: dataUrl }),
      });
      const d = await r.json();
      if (d.transcript) {
        setTranscript(d.transcript);
        onToast(`Transcribed via ${d.engine}`);
      } else {
        onToast(d.message || d.error || 'Audio processed');
      }
    } catch (err: any) {
      onToast(`Upload failed: ${err.message}`);
    }
  }

  useEffect(() => {
    api.listRecordings().then(setRecordings).catch(() => {});
  }, []);

  function start() {
    setRecording(true);
    setElapsed(0);
    setTranscript('');
    timerRef.current = setInterval(() => setElapsed((e) => e + 1), 1000);
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SR) {
      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (e: any) => {
        let txt = '';
        for (let i = 0; i < e.results.length; i++) txt += e.results[i][0].transcript;
        setTranscript(txt);
      };
      try {
        rec.start();
        srRef.current = rec;
      } catch {}
    }
  }

  async function stopAndSave() {
    clearInterval(timerRef.current);
    try { srRef.current?.stop?.(); } catch {}
    setRecording(false);
    const saved = await api.createRecording({
      title: title.trim() || `Recording ${new Date().toLocaleTimeString()}`,
      duration_ms: elapsed * 1000,
      transcript: transcript || 'No speech transcript captured (type notes or enable browser microphone).',
    });
    setRecordings((p) => [saved, ...p]);
    setTitle('');
    setElapsed(0);
    onToast('Recording saved');
  }

  const fmt = (s: number) => `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;

  return (
    <>
      <div className="topbar">
        <div className="topbar-left"><span className="topbar-title">Recording & Transcribe</span></div>
      </div>
      <div className="studio-body">
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center', padding: 28 }}>
          <div className="voice-orb" style={{ width: 64, height: 64 }}>
            <span className="voice-spot s1" style={{ width: 46, height: 46 }} />
            <span className="voice-spot s2" style={{ width: 42, height: 42 }} />
            <span className="voice-spot s3" style={{ width: 38, height: 38 }} />
            <span className="voice-spot s4" style={{ width: 30, height: 30 }} />
          </div>
          <div style={{ fontSize: 28, fontWeight: 600, fontFamily: 'var(--loci-font-mono)' }}>{fmt(elapsed)}</div>
          <input
            className="field-input"
            style={{ maxWidth: 380, textAlign: 'center' }}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Session title (optional)"
          />
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            {recording ? (
              <button className="pill-btn primary" style={{ background: 'var(--loci-danger)' }} onClick={stopAndSave}>
                <Square size={14} fill="currentColor" />
                <span>Stop & Save</span>
              </button>
            ) : (
              <button className="pill-btn primary" onClick={start}>
                <Mic size={14} />
                <span>Start Recording</span>
              </button>
            )}
            <input ref={fileRef} type="file" accept="audio/*" hidden onChange={(e) => handleAudioUpload(e.target.files?.[0])} />
            <button className="pill-btn" onClick={() => fileRef.current?.click()}>
              <Upload size={14} />
              <span>Import Audio</span>
            </button>
          </div>
          <textarea
            className="field-textarea"
            rows={3}
            style={{ maxWidth: 560 }}
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            placeholder="Live transcript appears here (or paste notes to summarize)…"
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 18 }}>
          {recordings.map((r) => (
            <div key={r.id} className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <strong>{r.title}</strong>
                  <span style={{ marginLeft: 10, fontSize: 12, color: 'var(--loci-text-tertiary)', fontFamily: 'var(--loci-font-mono)' }}>
                    {fmt(Math.round((r.duration_ms || 0) / 1000))}
                  </span>
                </div>
                <button
                  className="row-mini-btn"
                  onClick={async () => {
                    await api.deleteRecording(r.id);
                    setRecordings((p) => p.filter((x) => x.id !== r.id));
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              {r.summary && <div style={{ fontSize: 12.5, color: 'var(--loci-accent)', marginTop: 6 }}>{r.summary}</div>}
              <div style={{ fontSize: 13, color: 'var(--loci-text-secondary)', marginTop: 6, whiteSpace: 'pre-wrap' }}>{r.transcript}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
