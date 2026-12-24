'use client';

import { useState } from 'react';
import { Bot, Mic, MicOff, Send } from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface AskMatchPanelProps {
  matchId: string;
}

interface QAItem {
  q: string;
  a: string;
}

const SUGGESTED = [
  'Who is the top scorer?',
  'Who is the best bowler?',
  'What is the current score and run rate?',
  'What is the weather tomorrow in London?',
];

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<QAItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask(qText: string) {
    const trimmed = qText.trim();
    if (!trimmed || loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ answer: string }>(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question: trimmed }),
      });
      setHistory((prev) => [{ q: trimmed, a: res.answer }, ...prev]);
      setQuestion('');
    } catch (err: any) {
      setError(err.message || 'Failed to get answer');
    } finally {
      setLoading(false);
    }
  }

  function startVoiceInput() {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError('Voice input is not supported in this browser.');
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    setListening(true);
    setError(null);

    recognition.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setQuestion(transcript);
        ask(transcript);
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognition.start();
  }

  return (
    <div className="flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-emerald-500" />
          <div>
            <h3 className="text-sm font-bold text-[var(--text)]">Ask the Match</h3>
            <p className="text-[11px] text-[var(--text-muted)]">Grounded strictly in live stored match stats</p>
          </div>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {SUGGESTED.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => ask(s)}
            className="rounded-full border border-[var(--border)] bg-[var(--card-inner)] px-2.5 py-1 text-[11px] text-[var(--text-muted)] hover:border-emerald-500/60 hover:text-emerald-500"
          >
            {s}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="mb-3 flex gap-2"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, top scorer, wickets..."
          aria-label="Ask a question about the match"
          className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--input-bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={startVoiceInput}
          aria-label="Voice Ask the Match"
          title="Voice Ask the Match"
          className={`rounded-xl border px-3 py-2 transition ${
            listening
              ? 'border-red-500 bg-red-500/20 text-red-400'
              : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
        <button
          type="submit"
          disabled={loading || !question.trim()}
          aria-label="Send question"
          className="rounded-xl bg-emerald-600 px-3 py-2 text-white hover:bg-emerald-500 disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>

      {error && (
        <div role="alert" className="mb-2 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {loading && <p className="mb-2 text-xs text-emerald-400">Checking stored match data...</p>}

      <div className="max-h-64 space-y-2.5 overflow-y-auto pr-1">
        {history.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500">
            Ask a question or tap a chip above to query live match data.
          </p>
        ) : (
          history.map((item, idx) => (
            <div key={idx} className="rounded-xl border border-[var(--border)] bg-[var(--card-inner)] p-3 text-xs">
              <p className="mb-1 font-semibold text-emerald-500">Q: {item.q}</p>
              <p className="text-[var(--text)]">{item.a}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
