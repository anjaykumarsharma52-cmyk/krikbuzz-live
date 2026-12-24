'use client';

import { Sparkles } from 'lucide-react';
import { InningsSummary, MatchScoreboard } from '@/lib/types';

interface ScorecardViewProps {
  scoreboard: MatchScoreboard | null;
  summaries: InningsSummary[];
}

export function ScorecardView({ scoreboard, summaries }: ScorecardViewProps) {
  if (!scoreboard || scoreboard.innings.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-[#121a21] p-6 text-center text-sm text-slate-400">
        No deliveries recorded yet. Waiting for the first ball...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {summaries.map((sum) => (
        <div
          key={sum.innings}
          className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-4"
        >
          <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
            <Sparkles className="h-4 w-4" />
            Innings {sum.innings} AI Summary
          </div>
          <p className="mb-2 text-sm font-semibold text-white">{sum.headline}</p>
          <ul className="list-disc space-y-1 pl-5 text-xs text-slate-300">
            {sum.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </div>
      ))}

      {scoreboard.innings.map((inn) => (
        <section
          key={inn.innings}
          aria-label={`${inn.battingTeam} Scorecard`}
          className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--card-inner)] px-4 py-3">
            <div>
              <h3 className="text-sm font-bold text-[var(--text)]">{inn.battingTeam} Innings</h3>
              <p className="text-xs text-[var(--text-muted)]">Extras: {inn.extras} · RR: {inn.runRate}</p>
            </div>
            <div className="text-right">
              <span className="text-lg font-extrabold text-emerald-500">
                {inn.runs}/{inn.wickets}
              </span>
              <span className="ml-2 text-xs text-[var(--text-muted)]">({inn.overs} ov)</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-900/40 text-slate-400">
                <tr>
                  <th className="px-4 py-2 font-semibold">Batter</th>
                  <th className="px-2 py-2 text-right font-semibold">R</th>
                  <th className="px-2 py-2 text-right font-semibold">B</th>
                  <th className="px-2 py-2 text-right font-semibold">4s</th>
                  <th className="px-2 py-2 text-right font-semibold">6s</th>
                  <th className="px-4 py-2 text-right font-semibold">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {inn.batters.map((b) => (
                  <tr key={b.name} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-white">
                        {b.name} {!b.isOut && <span className="text-emerald-400">*</span>}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {b.isOut ? b.dismissal : 'not out'}
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-bold text-white">{b.runs}</td>
                    <td className="px-2 py-2.5 text-right text-slate-300">{b.balls}</td>
                    <td className="px-2 py-2.5 text-right text-slate-300">{b.fours}</td>
                    <td className="px-2 py-2.5 text-right text-slate-300">{b.sixes}</td>
                    <td className="px-4 py-2.5 text-right text-slate-300">{b.strikeRate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="border-t border-slate-800 bg-slate-900/40 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Bowling ({inn.bowlingTeam})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-4 py-2 font-semibold">Bowler</th>
                  <th className="px-2 py-2 text-right font-semibold">O</th>
                  <th className="px-2 py-2 text-right font-semibold">R</th>
                  <th className="px-2 py-2 text-right font-semibold">W</th>
                  <th className="px-4 py-2 text-right font-semibold">Econ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {inn.bowlers.map((bw) => (
                  <tr key={bw.name} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2 font-medium text-white">{bw.name}</td>
                    <td className="px-2 py-2 text-right text-slate-300">{bw.overs}</td>
                    <td className="px-2 py-2 text-right text-slate-300">{bw.runs}</td>
                    <td className="px-2 py-2 text-right font-bold text-emerald-400">{bw.wickets}</td>
                    <td className="px-4 py-2 text-right text-slate-300">{bw.economy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
