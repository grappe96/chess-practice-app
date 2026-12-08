import { Chess } from '../vendor/chess.js/chess.js';
import { Engine } from './engine.js';
import { BoardView } from './board.js';
import * as store from './storage.js';
import {
  MATE_ALERT_MAX, CHANCE_MIN_GAIN, CHANCE_KEEP, scoreToCp, uciToMove, uciToSan,
  kingEscapeSquares, checkingMoves, other,
} from './coach.js';

// 엔진 난이도. Skill Level(0~20)과 탐색 깊이/시간을 같이 낮춘다.
export const LEVELS = [
  { name: '입문', skill: 0, depth: 1 },
  { name: '초급', skill: 2, depth: 2 },
  { name: '중하 (기본)', skill: 4, depth: 4 },
  { name: '중급', skill: 7, depth: 6 },
  { name: '중상', skill: 10, depth: 9 },
  { name: '상급', skill: 14, depth: 12 },
  { name: '고수', skill: 18, movetime: 800 },
  { name: '최강', skill: 20, movetime: 1500 },
];
const DEFAULT_LEVEL = 2;
const ENGINE_MIN_DELAY = 450;                    // 엔진이 너무 빨리 두면 수를 놓치기 쉬워서 최소 대기
const TURN_ANALYSIS = { depth: 14, movetime: 2500, tag: 'turn' }; // 내 차례 분석
const POST_ANALYSIS = { depth: 12, movetime: 1500, tag: 'post' }; // 내가 둔 뒤 국면 평가

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

const S = {
  chess: new Chess(),
  userColor: 'w',
  level: DEFAULT_LEVEL,
  over: false,
  result: '',
  thinking: false,
  token: 0,
  gameId: 0,       // 새 게임/게임 끝마다 바뀜
  ready: false,
  turn: null,      // 이번 내 차례의 알림 정보 (메이트/기회)
  records: [],     // 이번 게임의 알림 기록
  baseline: null,  // 내가 직전에 둔 뒤의 평가(내 기준, cp). 기회 판단 기준점
};

const play = new Engine('대국 엔진');
const ana = new Engine('분석 엔진');

const board = new BoardView($('board'), {
  getMoves: (sq) => {
    if (!S.ready || S.over || S.thinking || S.chess.turn() !== S.userColor) return [];
    return S.chess.moves({ square: sq, verbose: true });
  },
  onMove: (m) => userMove(m),
});

function kingSquare(chess, color) {
  return chess.findPiece({ type: 'k', color })[0];
}

function moveNoOf(fen) { return +fen.split(' ')[5] || 1; }

// ---------- 화면 갱신 ----------

function refreshBoard() {
  const hist = S.chess.history({ verbose: true });
  board.setLastMove(hist[hist.length - 1]);
  board.setCheck(S.chess.inCheck() ? kingSquare(S.chess, S.chess.turn()) : null);
  board.setPosition(S.chess.board());
  renderMoves();
}

function renderMoves() {
  const ol = $('moves');
  const hist = S.chess.history();
  ol.innerHTML = '';
  const start = new Chess(startFen());
  const list = start.turn() === 'b' ? [null, ...hist] : hist;
  let no = moveNoOf(startFen());
  for (let i = 0; i < list.length; i += 2) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="no">${no}.</span><span class="mv">${list[i] ?? '…'}</span><span class="mv">${list[i + 1] ?? ''}</span>`;
    ol.appendChild(li);
    no++;
  }
  ol.scrollTop = ol.scrollHeight;
}

function startFen() { return S.startFen || new Chess().fen(); }

function setStatus(text, over = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('over', over);
}

function setAnaState(text) { $('ana-state').textContent = text; }

function turnStatus() {
  if (S.over) return;
  const mine = S.chess.turn() === S.userColor;
  const check = S.chess.inCheck() ? ' — 체크!' : '';
  setStatus(mine ? `내 차례${check}` : `엔진 차례${check}`);
}

// ---------- 코치: 알림과 힌트 ----------

const HINT_LABELS = {
  mate: ['힌트 1: 상대 킹이 갈 수 있는 칸', '힌트 2: 체크 수 확인', '힌트 3: 첫 수 보기'],
  chance: ['힌트 1: 어떤 기물?', '힌트 2: 어느 칸?', '힌트 3: 정답 보기'],
};

function renderCoach() {
  const t = S.turn;
  const alertEl = $('alert');
  const hintBox = $('hint-box');
  const marks = {};
  const arrows = [];
  $('coach-idle').classList.toggle('hidden', !!t);
  if (!t) {
    alertEl.classList.add('hidden');
    hintBox.classList.add('hidden');
    board.setMarks({});
    board.setArrows([]);
    return;
  }
  alertEl.classList.remove('hidden');
  hintBox.classList.remove('hidden');
  alertEl.className = `alert ${t.kind}`;
  if (t.kind === 'mate') {
    alertEl.innerHTML = `♚ ${t.n}수 안에 메이트가 있어<span class="sub">수는 직접 찾아봐. 막히면 힌트를 하나씩 열어 봐.</span>`;
  } else {
    alertEl.innerHTML = `이 국면에 노릴 게 있어 👀<span class="sub">기물 하나 이상 얻을 수 있는 수가 있어.</span>`;
  }

  const parts = [];
  if (t.kind === 'mate') {
    if (t.hint >= 1) {
      const { king, squares } = kingEscapeSquares(t.fen, other(S.userColor));
      squares.forEach((sq) => { marks[sq] = 'mark-king'; });
      parts.push(squares.length
        ? `<p><span class="legend king"></span>상대 킹이 갈 수 있는 칸은 <b>${squares.length}개</b>야. 이 칸들을 막거나 지키면 킹이 도망갈 곳이 없어.</p>`
        : `<p><span class="legend king"></span>상대 킹(${king})은 지금 <b>움직일 칸이 하나도 없어</b>. 킹을 공격하는 수만 찾으면 돼.</p>`);
    }
    if (t.hint >= 2) {
      const checks = checkingMoves(t.fen);
      parts.push(checks.length
        ? `<p>체크부터 전부 확인해봐. 지금 둘 수 있는 체크 <b>${checks.length}개</b>:</p><div class="chips">${checks.map((m) => `<span class="chip">${esc(m.san)}</span>`).join('')}</div>`
        : `<p>체크부터 전부 확인해봐… 그런데 지금은 둘 수 있는 체크가 없어. 킹을 가두는 조용한 수가 먼저야.</p>`);
    }
    if (t.hint >= 3) {
      arrows.push({ from: t.best.slice(0, 2), to: t.best.slice(2, 4) });
      parts.push(`<p>첫 수는 <b>${esc(t.bestSan)}</b>. 그다음 수는 다시 스스로 찾아봐!</p>`);
    }
  } else {
    if (t.hint >= 1) {
      marks[t.best.slice(0, 2)] = 'mark-from';
      parts.push(`<p><span class="legend from"></span>파란 칸의 기물을 잘 봐.</p>`);
    }
    if (t.hint >= 2) {
      marks[t.best.slice(2, 4)] = 'mark-to';
      parts.push(`<p><span class="legend to"></span>그 기물이 주황 칸으로 가면 어떻게 될까?</p>`);
    }
    if (t.hint >= 3) {
      arrows.push({ from: t.best.slice(0, 2), to: t.best.slice(2, 4) });
      parts.push(`<p>정답은 <b>${esc(t.bestSan)}</b>.</p>`);
    }
  }
  $('hint-text').innerHTML = parts.join('');
  const btn = $('btn-hint');
  btn.classList.toggle('hidden', t.hint >= 3);
  btn.textContent = HINT_LABELS[t.kind][Math.min(t.hint, 2)];
  board.setMarks(marks);
  board.setArrows(arrows);
}

// 내 차례: 분석 엔진으로 메이트/기회를 찾는다
async function analyzeTurn() {
  const token = S.token;
  const fen = S.chess.fen();
  setAnaState('분석 중…');
  const res = await ana.search(fen, TURN_ANALYSIS);
  if (token !== S.token || res.cancelled || S.chess.fen() !== fen || S.over) return;
  setAnaState('');
  const line = res.lines[0];
  if (!line) return;
  const e1 = scoreToCp(line.score);
  let kind = null, n = 0;
  if (line.score.type === 'mate' && line.score.value > 0 && line.score.value <= MATE_ALERT_MAX) {
    kind = 'mate'; n = line.score.value;
  } else if (S.baseline !== null && e1 - S.baseline >= CHANCE_MIN_GAIN) {
    kind = 'chance';
  }
  if (!kind) return;
  const prev = S.records[S.records.length - 1];
  const rec = {
    kind, n, fen,
    moveNo: moveNoOf(fen),
    ply: S.chess.history().length,
    best: line.pv[0],
    bestSan: uciToSan(fen, line.pv[0]),
    e0: S.baseline, e1,
    hint: 0,
    status: 'pending',
    // 메이트 수순을 이어 가는 중에 다시 뜬 알림은 같은 기회로 본다
    cont: !!(prev && prev.kind === 'mate' && kind === 'mate' && prev.status === 'found' && prev.ply === S.chess.history().length - 2),
  };
  S.turn = rec;
  S.records.push(rec);
  renderCoach();
}

// 내가 둔 뒤의 국면을 평가해서 다음 기회 기준점을 만들고, 이번 알림을 맞혔는지 판정한다
async function postAnalyze(fenAfter, rec) {
  const game = S.gameId;
  const res = await ana.search(fenAfter, POST_ANALYSIS);
  if (game !== S.gameId || res.cancelled) return;
  const line = res.lines[0];
  if (!line) return;
  const e2 = -scoreToCp(line.score); // 상대 차례 점수를 내 기준으로
  S.baseline = e2;
  if (!rec || rec.status !== 'pending') return;
  rec.e2 = e2;
  let ok;
  if (rec.kind === 'mate') ok = line.score.type === 'mate' && line.score.value < 0 && -line.score.value <= rec.n - 1;
  else ok = e2 >= rec.e1 - CHANCE_KEEP;
  rec.status = ok ? (rec.hint >= 3 ? 'hinted' : 'found') : 'missed';
}

// ---------- 대국 흐름 ----------

function checkGameOver() {
  const c = S.chess;
  if (!c.isGameOver()) return false;
  let text;
  if (c.isCheckmate()) {
    const winner = other(c.turn());
    text = winner === S.userColor ? '체크메이트! 내가 이겼어 🎉' : '체크메이트… 엔진이 이겼어';
    S.result = winner === S.userColor ? 'win' : 'loss';
  } else {
    S.result = 'draw';
    if (c.isStalemate()) text = '스테일메이트 — 무승부';
    else if (c.isInsufficientMaterial()) text = '메이트할 기물이 부족해 — 무승부';
    else if (c.isThreefoldRepetition()) text = '같은 국면 3회 반복 — 무승부';
    else if (c.isDrawByFiftyMoves()) text = '50수 규칙 — 무승부';
    else text = '무승부';
  }
  endGame(text);
  return true;
}

function endGame(text) {
  S.over = true;
  S.gameId++;
  S.thinking = false;
  S.token++;
  play.cancelAll();
  ana.cancelAll();
  for (const r of S.records) if (r.status === 'pending') r.status = 'unknown';
  S.turn = null;
  renderCoach();
  setAnaState('');
  $('think').textContent = ' ';
  setStatus(text, true);
  $('btn-resign').disabled = true;
  board.clearSelection();
}

function userMove(m) {
  if (S.over || S.thinking || S.chess.turn() !== S.userColor) return;
  const fenBefore = S.chess.fen();
  try {
    S.chess.move({ from: m.from, to: m.to, promotion: m.promotion || 'q' });
  } catch (e) {
    board.clearSelection();
    return;
  }
  const rec = S.turn && S.turn.fen === fenBefore ? S.turn : null;
  S.turn = null;
  ana.cancelTag('turn');
  setAnaState('');
  renderCoach();
  refreshBoard();
  if (S.chess.isCheckmate() && rec) rec.status = rec.hint >= 3 ? 'hinted' : 'found';
  if (checkGameOver()) return;
  postAnalyze(S.chess.fen(), rec);
  engineMove();
}

async function engineMove() {
  const token = ++S.token;
  S.thinking = true;
  turnStatus();
  $('think').textContent = '생각 중…';
  const lv = LEVELS[S.level];
  const started = performance.now();
  const res = await play.search(S.chess.fen(), {
    depth: lv.depth, movetime: lv.movetime, options: { 'Skill Level': lv.skill },
  });
  const wait = ENGINE_MIN_DELAY - (performance.now() - started);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  if (token !== S.token || S.over) return;
  S.thinking = false;
  $('think').textContent = ' ';
  if (!res.bestmove) { checkGameOver(); return; }
  try {
    S.chess.move(uciToMove(res.bestmove));
  } catch (e) {
    setStatus('엔진 수를 적용하지 못했어. 새 게임을 눌러 줘.');
    return;
  }
  refreshBoard();
  if (checkGameOver()) return;
  turnStatus();
  analyzeTurn();
}

// opts.fen: 특정 국면에서 시작(복기 다시 두기 등). 이때 내 색은 그 국면의 차례.
// opts.baseline: 그 국면 직전의 평가(기회 알림 기준점)
function newGame(opts = {}) {
  S.token++;
  S.gameId++;
  play.cancelAll();
  ana.cancelAll();
  play.newGame();
  ana.newGame();
  const pick = $('sel-color').value;
  S.level = +$('sel-level').value;
  S.startFen = opts.fen || null;
  S.chess = new Chess(opts.fen || undefined);
  S.userColor = opts.fen ? S.chess.turn() : pick === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : pick;
  S.over = false;
  S.result = '';
  S.thinking = false;
  S.turn = null;
  S.records = [];
  S.baseline = opts.baseline ?? (opts.fen ? null : 0);
  $('btn-resign').disabled = false;
  board.setOrientation(S.userColor);
  board.clearSelection();
  renderCoach();
  setAnaState('');
  refreshBoard();
  $('name-top').textContent = `엔진 · ${LEVELS[S.level].name.replace(' (기본)', '')}`;
  $('name-bottom').textContent = `나 (${S.userColor === 'w' ? '백' : '흑'})`;
  if (S.chess.turn() !== S.userColor) engineMove();
  else { turnStatus(); analyzeTurn(); }
}

function setupControls() {
  const sel = $('sel-level');
  LEVELS.forEach((lv, i) => {
    const o = document.createElement('option');
    o.value = i; o.textContent = `${i + 1}. ${lv.name}`;
    sel.appendChild(o);
  });
  const st = store.getSettings();
  sel.value = Number.isInteger(st.level) && LEVELS[st.level] ? st.level : DEFAULT_LEVEL;
  if (['w', 'b', 'r'].includes(st.color)) $('sel-color').value = st.color;
  sel.addEventListener('change', () => {
    store.setSetting('level', +sel.value);
    // 난이도는 바로 다음 엔진 수부터 적용
    S.level = +sel.value;
    $('name-top').textContent = `엔진 · ${LEVELS[S.level].name.replace(' (기본)', '')}`;
  });
  $('sel-color').addEventListener('change', () => store.setSetting('color', $('sel-color').value));
  $('btn-new').addEventListener('click', () => newGame());
  $('btn-resign').addEventListener('click', () => {
    if (S.over) return;
    S.result = 'loss';
    endGame('기권했어. 다음 판에서 다시!');
  });
  $('btn-flip').addEventListener('click', () => board.setOrientation(board.orientation === 'w' ? 'b' : 'w'));
  $('btn-hint').addEventListener('click', () => {
    if (!S.turn || S.turn.hint >= 3) return;
    S.turn.hint++;
    renderCoach();
  });
}

async function main() {
  setupControls();
  refreshBoard();
  try {
    await Promise.all([play.init(), ana.init()]);
  } catch (e) {
    setStatus(`엔진을 불러오지 못했어: ${e.message}`);
    return;
  }
  S.ready = true;
  newGame();
}

main();

// 디버그·점검용
window.__app = { S, play, ana, board, newGame };
