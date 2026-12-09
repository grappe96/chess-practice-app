// 상대(엔진)가 둔 수의 의도를 규칙으로 판정한다.
import { Chess } from '../vendor/chess.js/chess.js';
import { pieceName } from './board.js';

export const INTENTS = [
  { id: 'attack', label: '내 기물을 노림', desc: '내 기물을 새로 공격해서 잡으려는 수' },
  { id: 'defend', label: '자기 기물을 지킴', desc: '위험한 자기 기물을 피하거나 지켜 주는 수' },
  { id: 'check', label: '내 킹을 압박', desc: '체크를 걸거나 내 킹 주변 칸을 노리는 수' },
  { id: 'mate', label: '메이트를 준비', desc: '그냥 두면 몇 수 안에 메이트가 되는 수' },
  { id: 'develop', label: '잠자던 기물을 꺼냄', desc: '처음 자리에 있던 기물을 움직이거나 캐슬링하는 수' },
];
// 여러 개가 맞으면 이 순서로 "핵심 의도"를 고른다
const PRIORITY = ['mate', 'check', 'attack', 'defend', 'develop'];
export const intentLabel = (id) => INTENTS.find((x) => x.id === id).label;

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NEAR = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

function squaresOf(chess, color) {
  const out = [];
  chess.board().forEach((row) => row.forEach((pc) => { if (pc && pc.color === color) out.push(pc); }));
  return out;
}

function kingZone(sq) {
  const f = sq.charCodeAt(0) - 97, r = +sq[1];
  const out = [sq];
  for (const [df, dr] of NEAR) {
    const nf = f + df, nr = r + dr;
    if (nf >= 0 && nf < 8 && nr >= 1 && nr <= 8) out.push(String.fromCharCode(97 + nf) + nr);
  }
  return out;
}

// 이 칸의 기물이 위험한가: 공격받는데 지켜 주는 기물이 없거나, 더 싼 기물에게 공격받음
function hanging(chess, sq, owner) {
  const pc = chess.get(sq);
  const enemy = owner === 'w' ? 'b' : 'w';
  const att = chess.attackers(sq, enemy);
  if (!att.length) return false;
  const def = chess.attackers(sq, owner);
  if (!def.length) return true;
  return att.some((a) => VALUE[chess.get(a).type] < VALUE[pc.type]);
}

// fenBefore: 엔진이 두기 전 국면, move: chess.js verbose move (엔진 수), threat: {n, move} | null
// 반환: { ids: [맞는 의도들], main, arrows: [{from,to}], marks: {sq: cls}, text } 또는 null(퀴즈로 내기 애매함)
export function classifyMove(fenBefore, move, threat) {
  const B = new Chess(fenBefore);
  const A = new Chess(fenBefore);
  A.move({ from: move.from, to: move.to, promotion: move.promotion });
  const opp = move.color;
  const me = opp === 'w' ? 'b' : 'w';
  const found = {};
  const name = (sq, chess = A) => `${pieceName(chess.get(sq).type)}(${sq})`;

  // 1) 메이트 위협
  if (threat) {
    found.mate = {
      arrows: [{ from: threat.move.slice(0, 2), to: threat.move.slice(2, 4) }],
      text: `그냥 두면 상대가 ${threat.n}수 안에 메이트할 수 있는 자리를 만든 수예요. 화살표가 그 첫 수예요.`,
    };
  }

  // 2) 체크·킹 압박
  const myKing = A.findPiece({ type: 'k', color: me })[0];
  if (move.san.includes('+') || move.san.includes('#')) {
    found.check = { arrows: [{ from: move.to, to: myKing }], text: '내 킹에 체크를 건 수예요.' };
  } else {
    const zone = kingZone(myKing);
    const after = zone.filter((sq) => A.attackers(sq, opp).includes(move.to)).length;
    const before = zone.filter((sq) => B.attackers(sq, opp).includes(move.from)).length;
    if (after >= 2 && after > before) {
      found.check = { arrows: [{ from: move.to, to: myKing }], text: `${name(move.to)}이(가) 내 킹 주변 칸 ${after}개를 노리고 있어요. 킹을 압박하는 수예요.` };
    }
  }

  // 3) 내 기물 공격: 새로 공격받게 된 내 기물 (킹 제외, 폰은 지켜지지 않을 때만)
  const newly = [];
  for (const pc of squaresOf(A, me)) {
    if (pc.type === 'k') continue;
    const now = A.attackers(pc.square, opp);
    if (!now.length) continue;
    const prev = B.attackers(pc.square, opp);
    const fresh = now.filter((a) => a === move.to || !prev.includes(a));
    if (!fresh.length) continue;
    if (pc.type === 'p' && !hanging(A, pc.square, me)) continue;
    newly.push({ sq: pc.square, by: fresh.includes(move.to) ? move.to : fresh[0], v: VALUE[pc.type] });
  }
  if (newly.length) {
    newly.sort((a, b) => b.v - a.v);
    const top = newly.slice(0, 2);
    found.attack = {
      arrows: top.map((x) => ({ from: x.by, to: x.sq })),
      text: `${top.map((x) => `내 ${name(x.sq)}`).join(', ')}을(를) 새로 공격하는 수예요.`,
    };
  }

  // 4) 자기 기물 방어: 공격받던 기물이 피하거나, 위험한 자기 기물을 새로 지킴
  if (B.attackers(move.from, me).length && hanging(B, move.from, opp)) {
    found.defend = { arrows: [{ from: move.from, to: move.to }], text: `공격받던 ${name(move.from, B)}을(를) 안전한 곳으로 옮긴 수예요.` };
  } else {
    for (const pc of squaresOf(A, opp)) {
      if (pc.type === 'k' || pc.square === move.to) continue;
      if (!hanging(B, pc.square, opp)) continue;
      if (hanging(A, pc.square, opp)) continue;
      found.defend = { arrows: [{ from: move.to, to: pc.square }], text: `위험하던 ${name(pc.square)}을(를) 지키는 수예요.` };
      break;
    }
  }

  // 5) 잠자던 기물을 꺼냄: 처음 줄(백 1줄, 흑 8줄)에 있던 나이트·비숍·룩·퀸이 나오거나 캐슬링
  const homeRank = opp === 'w' ? '1' : '8';
  if (move.san.startsWith('O-O')) {
    found.develop = { arrows: [{ from: move.from, to: move.to }], text: '캐슬링으로 킹을 안전하게 하고 룩을 꺼내는 수예요.' };
  } else if (['n', 'b', 'r', 'q'].includes(move.piece) && move.from[1] === homeRank && move.to[1] !== homeRank) {
    found.develop = { arrows: [{ from: move.from, to: move.to }], text: `처음 자리에 있던 ${pieceName(move.piece)}${move.piece === 'n' ? '를' : '을'} 꺼내 싸움에 끌어들이는 수예요.` };
  }

  const ids = PRIORITY.filter((id) => found[id]);
  if (!ids.length) return null;
  const main = ids[0];
  return { ids, main, ...found[main] };
}
