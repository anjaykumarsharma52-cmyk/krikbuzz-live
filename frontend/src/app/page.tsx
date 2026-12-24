'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BellOff,
  Bot,
  LogOut,
  MessageSquare,
  Moon,
  Play,
  Radio,
  RotateCcw,
  Shield,
  Sun,
  Trophy,
  User as UserIcon,
  WifiOff,
} from 'lucide-react';
import { apiFetch, WS_BASE } from '@/lib/api';
import {
  AuthUser,
  BallRecord,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchData,
  MatchScoreboard,
} from '@/lib/types';
import { AuthModal } from '@/components/AuthModal';
import { ScorecardView } from '@/components/ScorecardView';
import { AskMatchPanel } from '@/components/AskMatchPanel';

type TabKey = 'live' | 'scorecard' | 'predict' | 'chat' | 'ask';

const MATCH_ID = 'demo';

export default function KrikbuzzLivePage() {
  const [match, setMatch] = useState<MatchData | null>(null);
  const [scoreboard, setScoreboard] = useState<MatchScoreboard | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [myPredictions, setMyPredictions] = useState<Record<string, string>>({});

  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [activeTab, setActiveTab] = useState<TabKey>('live');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offlineCached, setOfflineCached] = useState(false);

  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authOpen, setAuthOpen] = useState(false);

  const [chatInput, setChatInput] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatSending, setChatSending] = useState(false);

  const [predError, setPredError] = useState<string | null>(null);
  const [predSuccess, setPredSuccess] = useState<string | null>(null);

  const [wicketAlerts, setWicketAlerts] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  const lastSeqRef = useRef<number>(0);
  const seenSeqsRef = useRef<Set<number>>(new Set());
  const wsRef = useRef<WebSocket | null>(null);
  const wicketAlertsRef = useRef(false);

  useEffect(() => {
    wicketAlertsRef.current = wicketAlerts;
  }, [wicketAlerts]);

  // Register PWA Service Worker & load saved theme/auth
  useEffect(() => {
    const savedTheme = localStorage.getItem('krikbuzz_theme');
    if (savedTheme === 'light') {
      setTheme('light');
      document.documentElement.classList.add('light');
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    const savedToken = localStorage.getItem('krikbuzz_token');
    const savedUser = localStorage.getItem('krikbuzz_user');
    if (savedToken && savedUser) {
      try {
        setToken(savedToken);
        setUser(JSON.parse(savedUser));
      } catch {
        localStorage.removeItem('krikbuzz_token');
        localStorage.removeItem('krikbuzz_user');
      }
    }
  }, []);

  const loadInitialData = useCallback(async (authTok?: string | null) => {
    try {
      setLoadError(null);
      const [matchRes, lbRes, chatRes] = await Promise.all([
        apiFetch<{ match: MatchData; scoreboard: MatchScoreboard; inningsSummaries: InningsSummary[] }>(
          `/api/matches/${MATCH_ID}`
        ),
        apiFetch<{ leaderboard: LeaderboardEntry[] }>(`/api/matches/${MATCH_ID}/leaderboard`),
        apiFetch<{ messages: ChatMessage[] }>(`/api/matches/${MATCH_ID}/chat`),
      ]);

      setMatch(matchRes.match);
      setScoreboard(matchRes.scoreboard);
      setSummaries(matchRes.inningsSummaries || []);
      setLeaderboard(lbRes.leaderboard || []);
      setChatMessages(chatRes.messages || []);
      setOfflineCached(false);

      // Cache latest scorecard for offline PWA mode
      localStorage.setItem(
        'krikbuzz_offline_snapshot',
        JSON.stringify({ match: matchRes.match, scoreboard: matchRes.scoreboard })
      );

      if (authTok) {
        const myPredRes = await apiFetch<{ predictions: { innings: number; over: number; bucket: string }[] }>(
          `/api/matches/${MATCH_ID}/predictions/me`,
          {},
          authTok
        ).catch(() => ({ predictions: [] }));
        const map: Record<string, string> = {};
        for (const p of myPredRes.predictions) {
          map[`${p.innings}-${p.over}`] = p.bucket;
        }
        setMyPredictions(map);
      }
    } catch (err: any) {
      const cached = localStorage.getItem('krikbuzz_offline_snapshot');
      if (cached) {
        const parsed = JSON.parse(cached);
        setMatch(parsed.match);
        setScoreboard(parsed.scoreboard);
        setOfflineCached(true);
      } else {
        setLoadError(err.message || 'Unable to connect to Krikbuzz Live server.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData(token);
  }, [loadInitialData, token]);

  // WebSocket with ordered reconnect replay (since=<lastSeq>)
  useEffect(() => {
    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    function connect() {
      if (cancelled) return;
      setWsStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      const ws = new WebSocket(`${WS_BASE}/ws?matchId=${MATCH_ID}&since=${lastSeqRef.current}`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setWsStatus('live');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);

          if (msg.type === 'ball') {
            if (seenSeqsRef.current.has(msg.seq)) return;
            seenSeqsRef.current.add(msg.seq);
            if (msg.seq > lastSeqRef.current) {
              lastSeqRef.current = msg.seq;
            }

            setBalls((prev) => [msg, ...prev].slice(0, 120));
            if (msg.scoreboard) {
              setScoreboard(msg.scoreboard);
              localStorage.setItem(
                'krikbuzz_offline_snapshot',
                JSON.stringify({ match, scoreboard: msg.scoreboard })
              );
            } else if (!msg.replayed) {
              loadInitialData(token);
            }

            if (!msg.replayed && Boolean(msg.is_wicket) && wicketAlertsRef.current) {
              if ('Notification' in window && Notification.permission === 'granted') {
                new Notification('WICKET on Krikbuzz Live!', {
                  body: `${msg.batter} is OUT (${msg.wicket_type || 'out'}) by ${msg.bowler}!`,
                });
              }
            }
          } else if (msg.type === 'commentary_update') {
            setBalls((prev) =>
              prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b))
            );
          } else if (msg.type === 'leaderboard') {
            setLeaderboard(msg.leaderboard || []);
          } else if (msg.type === 'chat' && msg.message) {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === msg.message.id)) return prev;
              return [...prev, msg.message].slice(-60);
            });
          } else if (msg.type === 'innings_summary') {
            setSummaries((prev) => {
              const filtered = prev.filter((s) => s.innings !== msg.innings);
              return [...filtered, { innings: msg.innings, ...msg.summary }];
            });
          } else if (msg.type === 'innings_break' || msg.type === 'match_completed') {
            loadInitialData(token);
          } else if (msg.type === 'match_reset') {
            setBalls([]);
            setSummaries([]);
            setMyPredictions({});
            loadInitialData(token);
          }
        } catch {
          // Ignore malformed message
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setWsStatus('reconnecting');
        attempt += 1;
        const delay = Math.min(1000 * Math.pow(1.5, attempt), 6000);
        reconnectTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.classList.toggle('light', next === 'light');
    localStorage.setItem('krikbuzz_theme', next);
  }

  async function toggleWicketAlerts() {
    if (!('Notification' in window)) return;
    if (!wicketAlerts) {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') setWicketAlerts(true);
    } else {
      setWicketAlerts(false);
    }
  }

  function handleAuthSuccess(newToken: string, newUser: AuthUser) {
    setToken(newToken);
    setUser(newUser);
    localStorage.setItem('krikbuzz_token', newToken);
    localStorage.setItem('krikbuzz_user', JSON.stringify(newUser));
  }

  function handleLogout() {
    setToken(null);
    setUser(null);
    setMyPredictions({});
    localStorage.removeItem('krikbuzz_token');
    localStorage.removeItem('krikbuzz_user');
  }

  const activeInnings = scoreboard?.activeInnings || null;
  const currentInningsNum = scoreboard?.currentInnings || 1;
  const nextPredictOver = useMemo(() => {
    if (!activeInnings) return 1;
    // If current over hasn't started (0 legal balls), allow predicting currentOverNum; else next over
    return activeInnings.currentOverLegalBalls === 0 && balls.filter((b) => b.innings === currentInningsNum && b.over_num === activeInnings.currentOverNum).length === 0
      ? activeInnings.currentOverNum
      : activeInnings.currentOverNum + 1;
  }, [activeInnings, balls, currentInningsNum]);

  const overLimit = match?.overs_limit || 5;
  const canPredictNextOver = nextPredictOver <= overLimit && match?.status !== 'completed';
  const nextPredKey = `${currentInningsNum}-${nextPredictOver}`;

  async function submitPrediction(bucket: '0-5' | '6-10' | '11+') {
    if (!token) {
      setAuthOpen(true);
      return;
    }
    setPredError(null);
    setPredSuccess(null);
    try {
      await apiFetch(
        `/api/matches/${MATCH_ID}/predictions`,
        {
          method: 'POST',
          body: JSON.stringify({ innings: currentInningsNum, over: nextPredictOver, bucket }),
        },
        token
      );
      setMyPredictions((prev) => ({ ...prev, [nextPredKey]: bucket }));
      setPredSuccess(`Locked "${bucket}" for Innings ${currentInningsNum}, Over ${nextPredictOver}!`);
    } catch (err: any) {
      setPredError(err.message || 'Prediction failed');
    }
  }

  async function sendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      setAuthOpen(true);
      return;
    }
    const text = chatInput.trim();
    if (!text || chatSending) return;
    setChatError(null);
    setChatSending(true);
    try {
      await apiFetch(
        `/api/matches/${MATCH_ID}/chat`,
        { method: 'POST', body: JSON.stringify({ text }) },
        token
      );
      setChatInput('');
    } catch (err: any) {
      setChatError(err.message || 'Failed to send message');
    } finally {
      setChatSending(false);
    }
  }

  async function triggerSimulate(body: { count?: number; reset?: boolean }) {
    if (!token) return;
    await apiFetch(`/api/matches/${MATCH_ID}/simulate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }, token).catch(() => {});
  }

  function renderBallBadge(b: BallRecord) {
    if (Boolean(b.is_wicket)) {
      return <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-xs font-extrabold text-white">W</span>;
    }
    if (b.extra_type === 'wide') {
      return <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-amber-600 text-[11px] font-bold text-white">WD</span>;
    }
    if (b.extra_type === 'noball') {
      return <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-amber-600 text-[11px] font-bold text-white">NB</span>;
    }
    if (b.runs === 6) {
      return <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-purple-600 text-xs font-extrabold text-white">6</span>;
    }
    if (b.runs === 4) {
      return <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-xs font-extrabold text-white">4</span>;
    }
    return (
      <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-700 bg-slate-800 text-xs font-bold text-slate-200">
        {b.runs}
      </span>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-emerald-900/40 bg-[#007a5a] shadow-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="rounded-lg bg-white px-2 py-0.5 text-sm font-black tracking-tight text-[#007a5a]">
              KRIKBUZZ
            </span>
            <span className="text-xs font-semibold uppercase tracking-wider text-emerald-100">Live</span>
            <span
              aria-live="polite"
              className={`ml-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                wsStatus === 'live'
                  ? 'bg-emerald-950/60 text-emerald-200'
                  : 'bg-amber-950/70 text-amber-200'
              }`}
            >
              <Radio className={`h-3 w-3 ${wsStatus === 'live' ? 'animate-pulse text-emerald-400' : ''}`} />
              {wsStatus === 'live' ? 'LIVE' : wsStatus === 'reconnecting' ? 'RECONNECTING' : 'CONNECTING'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
              className="rounded-lg bg-black/20 p-2 text-white hover:bg-black/30"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-300" /> : <Moon className="h-4 w-4 text-white" />}
            </button>

            <button
              type="button"
              onClick={toggleWicketAlerts}
              aria-label={wicketAlerts ? 'Disable wicket alerts' : 'Enable wicket alerts'}
              title="Wicket Push Notifications"
              className="rounded-lg bg-black/20 p-2 text-white hover:bg-black/30"
            >
              {wicketAlerts ? <Bell className="h-4 w-4 text-amber-300" /> : <BellOff className="h-4 w-4" />}
            </button>

            {user ? (
              <div className="flex items-center gap-2 rounded-lg bg-black/20 px-2.5 py-1.5 text-xs">
                <UserIcon className="h-3.5 w-3.5 text-emerald-200" />
                <span className="hidden font-semibold sm:inline">{user.name}</span>
                {user.role === 'admin' && (
                  <span className="rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-900">
                    ADMIN
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Log out"
                  className="ml-1 text-emerald-100 hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthOpen(true)}
                className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-[#007a5a] hover:bg-emerald-50"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-3 py-4 sm:px-4">
        {offlineCached && (
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
            <WifiOff className="h-4 w-4" />
            Offline mode: showing last cached scorecard.
          </div>
        )}

        {loadError && (
          <div role="alert" className="mb-4 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
            {loadError}
          </div>
        )}

        {/* Score Hero Card */}
        {loading ? (
          <div className="mb-4 h-36 animate-pulse rounded-2xl bg-slate-800/60" />
        ) : (
          <section
            aria-label="Live Scoreboard"
            className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-lg"
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
              <span className="font-semibold text-emerald-500">{match?.title || 'Live Match'}</span>
              <span>{match?.venue}</span>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="flex items-baseline gap-3">
                  <h1 className="text-2xl font-black tracking-tight text-[var(--text)] sm:text-3xl">
                    {activeInnings ? `${activeInnings.battingTeam}` : match?.batting_team}{' '}
                    <span className="text-emerald-500">
                      {activeInnings ? `${activeInnings.runs}/${activeInnings.wickets}` : '0/0'}
                    </span>
                  </h1>
                  <span className="text-sm font-semibold text-[var(--text-muted)]">
                    ({activeInnings ? activeInnings.overs : '0.0'} / {overLimit} ov)
                  </span>
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
                  <span>CRR: <strong className="text-[var(--text)]">{activeInnings?.runRate ?? '0.00'}</strong></span>
                  {scoreboard?.target && (
                    <span>
                      Target: <strong className="text-amber-500">{scoreboard.target}</strong>
                      {scoreboard.requiredRuns !== null && (
                        <> · Need <strong className="text-[var(--text)]">{scoreboard.requiredRuns}</strong> (RRR {scoreboard.requiredRate ?? '-'})</>
                      )}
                    </span>
                  )}
                  {match?.winner && (
                    <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 font-bold text-emerald-300">
                      Winner: {match.winner}
                    </span>
                  )}
                </div>
              </div>

              {/* Recent 6 balls strip */}
              <div className="flex items-center gap-1.5" aria-label="Recent deliveries">
                {balls.slice(0, 6).reverse().map((b) => (
                  <div key={b.seq} title={`Over ${b.over_num - 1}.${b.ball_in_over}`}>
                    {renderBallBadge(b)}
                  </div>
                ))}
              </div>
            </div>

            {/* Admin Simulator Controls */}
            {user?.role === 'admin' && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3">
                <span className="flex items-center gap-1 text-[11px] font-bold uppercase text-amber-400">
                  <Shield className="h-3.5 w-3.5" /> Admin Simulator:
                </span>
                <button
                  type="button"
                  onClick={() => triggerSimulate({ count: 1 })}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  <Play className="h-3 w-3" /> +1 Ball
                </button>
                <button
                  type="button"
                  onClick={() => triggerSimulate({ count: 6 })}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                >
                  +6 Balls
                </button>
                <button
                  type="button"
                  onClick={() => triggerSimulate({ reset: true })}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-600/80 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-600"
                >
                  <RotateCcw className="h-3 w-3" /> Reset Match
                </button>
              </div>
            )}
          </section>
        )}

        {/* Mobile Navigation Tabs */}
        <nav aria-label="Match sections" className="mb-4 flex gap-1.5 overflow-x-auto pb-1 lg:hidden">
          {[
            { key: 'live', label: 'Live Feed', icon: Activity },
            { key: 'scorecard', label: 'Scorecard', icon: Trophy },
            { key: 'predict', label: 'Predict', icon: Trophy },
            { key: 'chat', label: 'Fan Chat', icon: MessageSquare },
            { key: 'ask', label: 'Ask AI', icon: Bot },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key as TabKey)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                  activeTab === t.key
                    ? 'bg-emerald-600 text-white'
                    : 'border border-[var(--border)] bg-[var(--card)] text-[var(--text-muted)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </nav>

        {/* Main Responsive Grid */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Column: Live Feed & Scorecard */}
          <div className="space-y-4 lg:col-span-7">
            <div className="hidden gap-2 lg:flex">
              <button
                type="button"
                onClick={() => setActiveTab('live')}
                className={`rounded-xl px-4 py-2 text-xs font-bold ${
                  activeTab !== 'scorecard' ? 'bg-emerald-600 text-white' : 'bg-[var(--card)] text-[var(--text-muted)] border border-[var(--border)]'
                }`}
              >
                Ball-by-Ball Commentary
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('scorecard')}
                className={`rounded-xl px-4 py-2 text-xs font-bold ${
                  activeTab === 'scorecard' ? 'bg-emerald-600 text-white' : 'bg-[var(--card)] text-[var(--text-muted)] border border-[var(--border)]'
                }`}
              >
                Full Scorecard & AI Summary
              </button>
            </div>

            {activeTab === 'scorecard' ? (
              <ScorecardView scoreboard={scoreboard} summaries={summaries} />
            ) : (
              <section
                aria-label="Ball by ball commentary"
                className={`${activeTab === 'live' ? 'block' : 'hidden lg:block'} rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4`}
              >
                <h2 className="mb-3 text-sm font-bold text-[var(--text)]">Ball-by-Ball Live Feed</h2>
                {balls.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                    Connecting to live match stream...
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {balls.map((b) => (
                      <li
                        key={b.seq}
                        className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--card-inner)] p-3"
                      >
                        <div className="flex flex-col items-center gap-1 pt-0.5">
                          {renderBallBadge(b)}
                          <span className="text-[10px] font-semibold text-[var(--text-muted)]">
                            {b.over_num - 1}.{b.ball_in_over}
                          </span>
                        </div>
                        <div className="flex-1">
                          <div className="mb-0.5 flex items-center justify-between text-xs">
                            <span className="font-bold text-[var(--text)]">
                              {b.bowler} to {b.batter}
                            </span>
                            <span className="text-[10px] text-[var(--text-muted)]">#{b.seq}</span>
                          </div>
                          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                            {b.commentary || 'Delivery bowled.'}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>

          {/* Right Column: Predictions + Leaderboard, Fan Chat, Ask AI */}
          <div className="space-y-4 lg:col-span-5">
            {/* Over Predictions + Leaderboard */}
            <section
              aria-label="Over predictions and leaderboard"
              className={`${activeTab === 'predict' ? 'block' : 'hidden lg:block'} rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4`}
            >
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--text)]">
                  <Trophy className="h-4 w-4 text-amber-400" />
                  Over Predictor
                </h2>
                <span className="text-[11px] text-[var(--text-muted)]">10 pts exact · 3 pts adjacent</span>
              </div>

              {canPredictNextOver ? (
                <div className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--card-inner)] p-3">
                  <p className="mb-2 text-xs font-semibold text-[var(--text)]">
                    Predict runs in <span className="text-emerald-500">Innings {currentInningsNum}, Over {nextPredictOver}</span>:
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {(['0-5', '6-10', '11+'] as const).map((bucket) => {
                      const chosen = myPredictions[nextPredKey] === bucket;
                      return (
                        <button
                          key={bucket}
                          type="button"
                          disabled={Boolean(myPredictions[nextPredKey])}
                          onClick={() => submitPrediction(bucket)}
                          className={`rounded-xl py-2 text-xs font-bold transition ${
                            chosen
                              ? 'bg-emerald-600 text-white ring-2 ring-emerald-400'
                              : 'border border-slate-700 bg-slate-800 text-slate-200 hover:border-emerald-500 disabled:opacity-50'
                          }`}
                        >
                          {bucket} runs
                        </button>
                      );
                    })}
                  </div>
                  {predSuccess && <p className="mt-2 text-[11px] text-emerald-400">{predSuccess}</p>}
                  {predError && <p className="mt-2 text-[11px] text-red-400">{predError}</p>}
                </div>
              ) : (
                <p className="mb-4 rounded-xl bg-slate-900/60 p-3 text-xs text-slate-400">
                  Predictions locked for the final over / completed innings.
                </p>
              )}

              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                Live Leaderboard
              </h3>
              {leaderboard.length === 0 ? (
                <p className="text-xs text-slate-500">No predictions scored yet. Be the first!</p>
              ) : (
                <ul className="space-y-1.5">
                  {leaderboard.slice(0, 5).map((entry, idx) => (
                    <li
                      key={entry.userId}
                      className="flex items-center justify-between rounded-lg bg-slate-900/50 px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-slate-200">
                        <span className="mr-2 font-bold text-amber-400">#{idx + 1}</span>
                        {entry.name}
                      </span>
                      <span className="font-bold text-emerald-400">{entry.points} pts</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Fan Chat */}
            <section
              aria-label="Live fan chat"
              className={`${activeTab === 'chat' ? 'block' : 'hidden lg:block'} rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4`}
            >
              <div className="mb-2 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--text)]">
                  <MessageSquare className="h-4 w-4 text-emerald-500" />
                  Fan Chat
                </h2>
                <span className="text-[11px] text-[var(--text-muted)]">AI Moderated · 5 msgs/10s</span>
              </div>

              <div className="mb-3 max-h-48 space-y-2 overflow-y-auto pr-1">
                {chatMessages.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[var(--text-muted)]">No messages yet. Say hello!</p>
                ) : (
                  chatMessages.map((m) => (
                    <div key={m.id} className="rounded-lg bg-[var(--card-inner)] px-3 py-1.5 text-xs">
                      <span className="mr-1.5 font-bold text-emerald-500">{m.user_name}:</span>
                      <span className="text-[var(--text)]">{m.text}</span>
                    </div>
                  ))
                )}
              </div>

              {chatError && (
                <div role="alert" className="mb-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs text-red-400">
                  {chatError}
                </div>
              )}

              <form onSubmit={sendChat} className="flex gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={user ? 'Cheer for your team...' : 'Sign in to chat...'}
                  aria-label="Fan chat message"
                  className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--input-bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={chatSending}
                  className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  Send
                </button>
              </form>
            </section>

            {/* Ask the Match (Grounded AI + Voice Bonus) */}
            <div className={`${activeTab === 'ask' ? 'block' : 'hidden lg:block'}`}>
              <AskMatchPanel matchId={MATCH_ID} />
            </div>
          </div>
        </div>
      </main>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onSuccess={handleAuthSuccess}
      />
    </div>
  );
}
