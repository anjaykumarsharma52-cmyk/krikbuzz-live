import { config } from '../config';
import { BallRecord, InningsScoreboard, MatchScoreboard } from './cricketEngine';

const ABUSIVE_PATTERNS = [
  /\b(fuck|shit|bitch|asshole|bastard|dick|cunt|slut|whore|motherfucker|madarchod|behenchod|chutiya|bhosdike|gaandu|harami|kutta|kamina)\b/i,
  /\b(kill yourself|kys|die|rape|terrorist)\b/i,
];

async function callLLM(systemPrompt: string, userPrompt: string, timeoutMs = 4000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (config.groqApiKey) {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.groqApiKey}`,
        },
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.2,
          max_tokens: 220,
        }),
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as any;
        return data.choices?.[0]?.message?.content?.trim() || null;
      }
    }

    if (config.geminiApiKey) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${config.geminiApiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ parts: [{ text: userPrompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 220 },
          }),
          signal: controller.signal,
        }
      );
      if (res.ok) {
        const data = (await res.json()) as any;
        return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
      }
    }

    if (config.openRouterApiKey) {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.openRouterApiKey}`,
        },
        body: JSON.stringify({
          model: 'meta-llama/llama-3.1-8b-instruct:free',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.2,
          max_tokens: 220,
        }),
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as any;
        return data.choices?.[0]?.message?.content?.trim() || null;
      }
    }
  } catch {
    // Timeout or network error: fall back gracefully
  } finally {
    clearTimeout(timer);
  }

  return null;
}

export async function generateBallCommentary(ball: BallRecord): Promise<string> {
  const ballFact = {
    over: `${ball.over_num - 1}.${ball.ball_in_over}`,
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    extras: ball.extras,
    extra_type: ball.extra_type,
    is_wicket: Boolean(ball.is_wicket),
    wicket_type: ball.wicket_type,
  };

  const llmReply = await callLLM(
    'You are a crisp cricket commentator. Write EXACTLY ONE short, exciting commentary sentence using ONLY the provided ball JSON. Do not invent any score, stadium, or stats not in the JSON.',
    JSON.stringify(ballFact),
    2500
  );

  if (llmReply) {
    return llmReply.replace(/\n+/g, ' ').slice(0, 220);
  }

  return buildFallbackCommentary(ball);
}

export function buildFallbackCommentary(ball: BallRecord): string {
  if (Boolean(ball.is_wicket)) {
    return `OUT! ${ball.bowler} strikes — ${ball.batter} departs (${ball.wicket_type || 'out'})!`;
  }
  if (ball.extra_type === 'wide') {
    return `Wide delivery down the leg side from ${ball.bowler}, ${ball.extras} extra run added.`;
  }
  if (ball.extra_type === 'noball') {
    return `No-ball by ${ball.bowler}! ${ball.batter} picks up ${ball.runs} off it + 1 extra.`;
  }
  if (ball.runs === 6) {
    return `MAXIMUM! ${ball.batter} launches ${ball.bowler} deep into the stands for SIX!`;
  }
  if (ball.runs === 4) {
    return `FOUR! Cracking shot by ${ball.batter} off ${ball.bowler}, races away to the fence.`;
  }
  if (ball.runs === 0) {
    return `Tight delivery from ${ball.bowler}, ${ball.batter} defends solidly for no run.`;
  }
  return `${ball.batter} works ${ball.bowler} away for ${ball.runs} run${ball.runs > 1 ? 's' : ''}.`;
}

export async function moderateChatMessage(text: string): Promise<{ allowed: boolean; reason?: string }> {
  const trimmed = text.trim();
  if (!trimmed) {
    return { allowed: false, reason: 'Message cannot be empty' };
  }

  for (const pattern of ABUSIVE_PATTERNS) {
    if (pattern.test(trimmed)) {
      return { allowed: false, reason: 'Message blocked by moderation: abusive or hateful language detected.' };
    }
  }

  const llmDecision = await callLLM(
    'You are a strict chat moderator for a family-friendly cricket match chat. Reply ONLY with "ALLOW" or "BLOCK: <short reason>". Block profanity, hate speech, harassment, slurs, or threats. Allow normal cricket banter and cheering.',
    trimmed,
    2500
  );

  if (llmDecision && llmDecision.toUpperCase().startsWith('BLOCK')) {
    return {
      allowed: false,
      reason: llmDecision.slice(6).trim() || 'Message blocked by AI moderation.',
    };
  }

  return { allowed: true };
}

export async function answerMatchQuestion(
  question: string,
  match: { id: string; title: string; venue: string; status: string; target: number | null; winner: string | null },
  scoreboard: MatchScoreboard,
  recentBalls: BallRecord[]
): Promise<string> {
  const allBatters = scoreboard.innings.flatMap((inn) =>
    inn.batters.map((b) => ({ innings: inn.innings, team: inn.battingTeam, ...b }))
  );
  const allBowlers = scoreboard.innings.flatMap((inn) =>
    inn.bowlers.map((b) => ({ innings: inn.innings, team: inn.bowlingTeam, ...b }))
  );

  const sortedBatters = [...allBatters].sort((a, b) => b.runs - a.runs);
  const sortedBowlers = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy);

  const factSheet = {
    matchTitle: match.title,
    venue: match.venue,
    status: match.status,
    target: match.target,
    winner: match.winner,
    inningsSummary: scoreboard.innings.map((inn) => ({
      innings: inn.innings,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      score: `${inn.runs}/${inn.wickets}`,
      overs: inn.overs,
      runRate: inn.runRate,
      extras: inn.extras,
    })),
    topScorer: sortedBatters[0] || null,
    bestBowler: sortedBowlers[0] || null,
    batters: allBatters,
    bowlers: allBowlers,
    last6Balls: recentBalls.slice(-6).map((b) => ({
      seq: b.seq,
      innings: b.innings,
      batter: b.batter,
      bowler: b.bowler,
      runs: b.runs,
      extras: b.extras,
      isWicket: Boolean(b.is_wicket),
    })),
  };

  const llmAnswer = await callLLM(
    `You are "Ask the Match" AI for Krikbuzz Live.
STRICT GROUNDING RULES:
1. Answer ONLY using the exact numbers and facts in the JSON below.
2. NEVER invent, estimate, or guess any statistic, player, weather, pitch report, or historical fact not in the JSON.
3. If the JSON does not contain enough information to answer the question, explicitly refuse by saying: "I cannot answer that from the stored match data." and mention what data is available.
4. Keep answers concise (1-3 sentences).`,
    `MATCH DATA JSON:\n${JSON.stringify(factSheet)}\n\nUSER QUESTION: ${question}`,
    4500
  );

  if (llmAnswer) {
    return llmAnswer;
  }

  // Deterministic grounded fallback when no LLM API key is configured
  const q = question.toLowerCase();
  const active = scoreboard.activeInnings;

  if (!active || scoreboard.innings.length === 0) {
    return 'No balls have been bowled in this match yet, so I cannot answer match stats.';
  }

  if (q.includes('top scorer') || q.includes('highest run') || q.includes('most runs') || q.includes('leading run')) {
    const top = sortedBatters[0];
    if (!top) return 'I cannot answer that from the stored match data because no batting records exist yet.';
    return `The top scorer so far is ${top.name} (${top.team}) with ${top.runs} runs off ${top.balls} balls (SR ${top.strikeRate}).`;
  }

  if (q.includes('best bowler') || q.includes('most wicket') || q.includes('top bowler') || q.includes('highest wicket')) {
    const top = sortedBowlers[0];
    if (!top) return 'I cannot answer that from the stored match data because no bowling records exist yet.';
    return `The leading bowler so far is ${top.name} (${top.team}) with ${top.wickets} wicket(s) for ${top.runs} runs in ${top.overs} overs (Econ ${top.economy}).`;
  }

  if (q.includes('score') || q.includes('run rate') || q.includes('overs') || q.includes('status')) {
    return `${active.battingTeam} are ${active.runs}/${active.wickets} in ${active.overs} overs (Run Rate: ${active.runRate})${
      match.target ? `, chasing a target of ${match.target}` : ''
    }.`;
  }

  if (q.includes('venue') || q.includes('where') || q.includes('stadium')) {
    return `This match (${match.title}) is being played at ${match.venue}.`;
  }

  return `I cannot answer that from the stored match data. Available data covers current score (${active.battingTeam} ${active.runs}/${active.wickets} in ${active.overs} overs), batter stats, bowler stats, and recent balls.`;
}

export async function generateInningsSummary(innings: InningsScoreboard): Promise<{ headline: string; highlights: string[] }> {
  const topBatter = [...innings.batters].sort((a, b) => b.runs - a.runs)[0];
  const topBowler = [...innings.bowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0];

  const fact = {
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    score: `${innings.runs}/${innings.wickets}`,
    overs: innings.overs,
    runRate: innings.runRate,
    topBatter: topBatter ? `${topBatter.name} (${topBatter.runs} off ${topBatter.balls})` : null,
    topBowler: topBowler ? `${topBowler.name} (${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs})` : null,
  };

  const llmRaw = await callLLM(
    'Summarize this cricket innings using ONLY the provided JSON. Return JSON with keys "headline" (string) and "highlights" (array of exactly 3 short bullet strings).',
    JSON.stringify(fact),
    3500
  );

  if (llmRaw) {
    try {
      const cleaned = llmRaw.replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(cleaned);
      if (parsed.headline && Array.isArray(parsed.highlights) && parsed.highlights.length >= 3) {
        return { headline: parsed.headline, highlights: parsed.highlights.slice(0, 3) };
      }
    } catch {
      // Fallback below
    }
  }

  return {
    headline: `${innings.battingTeam} posted ${innings.runs}/${innings.wickets} in ${innings.overs} overs (RR ${innings.runRate}).`,
    highlights: [
      `Final innings total: ${innings.runs}/${innings.wickets} at a run rate of ${innings.runRate}.`,
      topBatter
        ? `Top batting effort: ${topBatter.name} scored ${topBatter.runs} runs off ${topBatter.balls} balls.`
        : `Extras conceded by ${innings.bowlingTeam}: ${innings.extras}.`,
      topBowler
        ? `Pick of the bowlers: ${topBowler.name} finished with ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs.`
        : `${innings.bowlingTeam} bowled ${innings.overs} overs.`,
    ],
  };
}
