import { Chess } from '../vendor/chess.js/chess.js';
import { Engine } from './engine.js';
import { BoardView } from './board.js';
import * as store from './storage.js';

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
const ENGINE_MIN_DELAY = 450; // 엔진이 너무 빨리 두면 수를 놓치기 쉬워서 최소 대기

const $ = (id) => document.getElementById(id);

const S = {
  chess: new Chess(),
  userColor: 'w',
  level: DEFAULT_LEVEL,
  over: false,
  result: '',
  thinking: false,
  token: 0,
  ready: false,
};

const play = new Engine('대국 엔진');

const board = new BoardView($('board'), {
  getMoves: (sq) => {
    if (!S.ready || S.over || S.thinking || S.chess.turn() !== S.userColor) return [];
    return S.chess.moves({ square: sq, verbose: true });
  },
  onMove: (m) => userMove(m),
});

function uciToMove(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

function kingSquare(chess, color) {
  return chess.findPiece({ type: 'k', color })[0];
}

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
  // 흑부터 시작한 국면이면 첫 칸을 비운다
  const startBlack = new Chess(startFen()).turn() === 'b';
  const list = startBlack ? [null, ...hist] : hist;
  let no = startNo();
  for (let i = 0; i < list.length; i += 2) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="no">${no}.</span><span class="mv">${list[i] ?? '…'}</span><span class="mv">${list[i + 1] ?? ''}</span>`;
    ol.appendChild(li);
    no++;
  }
  ol.scrollTop = ol.scrollHeight;
}

function startFen() { return S.startFen || new Chess().fen(); }
function startNo() { return +startFen().split(' ')[5] || 1; }

function setStatus(text, over = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('over', over);
}

function turnStatus() {
  if (S.over) return;
  const mine = S.chess.turn() === S.userColor;
  const check = S.chess.inCheck() ? ' — 체크!' : '';
  setStatus(mine ? `내 차례${check}` : `엔진 차례${check}`);
}

function checkGameOver() {
  const c = S.chess;
  if (!c.isGameOver()) return false;
  let text;
  if (c.isCheckmate()) {
    const winner = c.turn() === 'w' ? 'b' : 'w';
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
  S.thinking = false;
  S.token++;
  play.cancelAll();
  $('think').textContent = ' ';
  setStatus(text, true);
  $('btn-resign').disabled = true;
  board.clearSelection();
}

function userMove(m) {
  if (S.over || S.thinking || S.chess.turn() !== S.userColor) return;
  try {
    S.chess.move({ from: m.from, to: m.to, promotion: m.promotion || 'q' });
  } catch (e) {
    board.clearSelection();
    return;
  }
  refreshBoard();
  if (checkGameOver()) return;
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
}

// opts.fen: 특정 국면에서 시작(복기 다시 두기 등). 이때 내 색은 그 국면의 차례.
function newGame(opts = {}) {
  S.token++;
  play.cancelAll();
  play.newGame();
  const pick = $('sel-color').value;
  S.level = +$('sel-level').value;
  S.startFen = opts.fen || null;
  S.chess = new Chess(opts.fen || undefined);
  S.userColor = opts.fen ? S.chess.turn() : pick === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : pick;
  S.over = false;
  S.result = '';
  S.thinking = false;
  $('btn-resign').disabled = false;
  board.setOrientation(S.userColor);
  board.setArrows([]);
  board.setMarks({});
  board.clearSelection();
  refreshBoard();
  $('name-top').textContent = `엔진 · ${LEVELS[S.level].name.replace(' (기본)', '')}`;
  $('name-bottom').textContent = `나 (${S.userColor === 'w' ? '백' : '흑'})`;
  if (S.chess.turn() !== S.userColor) engineMove();
  else turnStatus();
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
}

async function main() {
  setupControls();
  refreshBoard();
  try {
    await play.init();
  } catch (e) {
    setStatus(`엔진을 불러오지 못했어: ${e.message}`);
    return;
  }
  S.ready = true;
  newGame();
}

main();

// 디버그·점검용
window.__app = { S, play, board, newGame };
