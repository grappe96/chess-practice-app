// 엔진 분석 결과를 연습용 정보(메이트 알림, 기회, 힌트)로 바꾸는 도우미들.
import { Chess } from '../vendor/chess.js/chess.js';

export const MATE_ALERT_MAX = 3;    // 이 수 이내 메이트면 알림
export const CHANCE_MIN_GAIN = 300; // 나이트·비숍 하나(약 +3점) 이상 이득이면 기회 알림
export const CHANCE_KEEP = 150;     // 이득에서 이만큼 넘게 잃으면 기회를 놓친 것으로 본다
const CLAMP = 2000;

// 엔진 점수(둔 쪽 기준)를 센티폰으로. 메이트는 큰 값으로 바꾸고 범위를 묶는다.
export function scoreToCp(score) {
  if (!score) return 0;
  let v = score.type === 'mate' ? (score.value > 0 ? 10000 - score.value * 10 : -10000 - score.value * 10) : score.value;
  return Math.max(-CLAMP, Math.min(CLAMP, v));
}

export function other(color) { return color === 'w' ? 'b' : 'w'; }

export function uciToMove(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

export function uciToSan(fen, uci) {
  try {
    const c = new Chess(fen);
    return c.move(uciToMove(uci)).san;
  } catch (e) { return uci; }
}

// 수순(uci 배열)을 SAN 배열로
export function pvToSan(fen, pv, max = 6) {
  const c = new Chess(fen);
  const out = [];
  for (const u of pv.slice(0, max)) {
    try { out.push(c.move(uciToMove(u)).san); } catch (e) { break; }
  }
  return out;
}

const NEIGHBORS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

// 상대 킹이 (상대 차례라면) 갈 수 있는 칸들. 상대 킹을 판에서 빼고 내 공격 범위를 계산한다.
export function kingEscapeSquares(fen, kingColor) {
  const c = new Chess(fen);
  const ksq = c.findPiece({ type: 'k', color: kingColor })[0];
  if (!ksq) return { king: null, squares: [] };
  c.remove(ksq);
  const f = ksq.charCodeAt(0) - 97, r = +ksq[1];
  const squares = [];
  for (const [df, dr] of NEIGHBORS) {
    const nf = f + df, nr = r + dr;
    if (nf < 0 || nf > 7 || nr < 1 || nr > 8) continue;
    const sq = String.fromCharCode(97 + nf) + nr;
    const pc = c.get(sq);
    if (pc && pc.color === kingColor) continue;
    if (c.isAttacked(sq, other(kingColor))) continue;
    squares.push(sq);
  }
  return { king: ksq, squares };
}

// 지금 둘 수 있는 체크 수 목록 (SAN)
export function checkingMoves(fen) {
  const c = new Chess(fen);
  return c.moves({ verbose: true }).filter((m) => /[+#]$/.test(m.san));
}
