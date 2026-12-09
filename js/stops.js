// 영상 판독식 복기에서 멈출 지점을 고른다.
import { Chess } from '../vendor/chess.js/chess.js';
import { classifyMove } from './intent.js';

export const MAX_STOPS = 6;       // 한 판 최대 멈춤
export const MAX_QUIZ = 3;        // 그중 퀴즈 최대
export const BLUNDER_LOSS = 300;  // 내 수 하나로 이만큼(약 3점) 넘게 잃으면 큰 실수
// 우선순위: 놓친 메이트 > 큰 실수 > 놓친 기회 > 퀴즈
export const STOP_KINDS = {
  mate: { label: '놓친 메이트', order: 0 },
  blunder: { label: '큰 실수', order: 1 },
  chance: { label: '놓친 기회', order: 2 },
  quiz: { label: '퀴즈', order: 3 },
};

// 처음부터 끝까지의 국면과 수 (verbose)
export function replayLine(game) {
  const c = new Chess(game.startFen || undefined);
  const fens = [c.fen()];
  const moves = [];
  for (const san of game.moves || []) {
    let m;
    try { m = c.move(san); } catch (e) { break; }
    moves.push(m);
    fens.push(c.fen());
  }
  return { fens, moves };
}

// 반환: [{ kind, at(그 국면까지 둔 반수), ... }] — at 순서로 정렬
export function buildStops(game, line = replayLine(game)) {
  const { fens, moves } = line;
  const me = game.userColor;
  const user = [];
  const used = new Set();
  for (const r of game.records || []) {
    if (r.cont || r.status !== 'missed' || r.ply == null || r.ply >= moves.length) continue;
    if (used.has(r.ply)) continue;
    used.add(r.ply);
    user.push({ kind: r.kind === 'mate' ? 'mate' : 'chance', at: r.ply, best: r.best, n: r.n, e1: r.e1, e2: r.e2, played: moves[r.ply] });
  }
  for (const [k, ev] of Object.entries(game.evals || {})) {
    const ply = +k;
    if (used.has(ply) || ply >= moves.length || ev.e1 == null || ev.e2 == null || !ev.best) continue;
    if (moves[ply].color !== me) continue;
    const loss = ev.e1 - ev.e2;
    if (loss < BLUNDER_LOSS) continue;
    // 엔진의 최선 수와 같은 수를 뒀다면 실수가 아니다 (평가 흔들림)
    if (moves[ply].from + moves[ply].to === ev.best.slice(0, 4)) continue;
    used.add(ply);
    user.push({ kind: 'blunder', at: ply, best: ev.best, e1: ev.e1, e2: ev.e2, loss, refute: ev.refute, played: moves[ply] });
  }

  // 상대 의도 퀴즈 후보: 엔진 수 중 잡기가 아니고 의도를 판정할 수 있는 것
  const quiz = [];
  moves.forEach((m, i) => {
    if (m.color === me || m.captured) return;
    const threat = (game.threats || {})[i] || null;
    let cls = null;
    try { cls = classifyMove(fens[i], m, threat); } catch (e) { cls = null; }
    if (cls) quiz.push({ kind: 'quiz', at: i + 1, move: m, fenBefore: fens[i], cls });
  });
  const pickedQuiz = pickQuizzes(quiz);

  const all = [...user, ...pickedQuiz].sort((a, b) => STOP_KINDS[a.kind].order - STOP_KINDS[b.kind].order || a.at - b.at);
  const out = [];
  let q = 0;
  for (const s of all) {
    if (out.length >= MAX_STOPS) break;
    if (s.kind === 'quiz') { if (q >= MAX_QUIZ) continue; q++; }
    out.push(s);
  }
  // 같은 국면이면 방금 둔 상대 수에 대한 퀴즈를 먼저
  return out.sort((a, b) => a.at - b.at || (a.kind === 'quiz' ? -1 : 0) - (b.kind === 'quiz' ? -1 : 0));
}

// 메이트 위협 수는 꼭, 나머지는 의도 종류가 겹치지 않게 판 전체에 고루
function pickQuizzes(list) {
  const out = [];
  const take = (s) => { if (out.length < MAX_QUIZ && !out.includes(s)) out.push(s); };
  list.filter((s) => s.cls.main === 'mate').forEach(take);
  const seen = new Set(out.map((s) => s.cls.main));
  // 앞·중간·뒤에서 고루 고르려고 세 구간으로 나눠 돈다
  const rest = list.filter((s) => !out.includes(s));
  const third = Math.ceil(rest.length / 3) || 1;
  const buckets = [rest.slice(0, third), rest.slice(third, third * 2), rest.slice(third * 2)];
  for (const b of buckets) {
    const pick = b.find((s) => !seen.has(s.cls.main)) || null;
    if (pick) { take(pick); seen.add(pick.cls.main); }
  }
  for (const s of rest) take(s);
  return out.sort((a, b) => a.at - b.at);
}

// 결과 카드용 숫자
export function gameCounts(game, stops) {
  const items = (game.records || []).filter((r) => !r.cont);
  return {
    mate: items.filter((r) => r.kind === 'mate' && r.status === 'missed').length,
    chance: items.filter((r) => r.kind === 'chance' && r.status === 'missed').length,
    quiz: stops.filter((s) => s.kind === 'quiz').length,
    stops: stops.length,
  };
}
