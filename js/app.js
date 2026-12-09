import { Chess } from '../vendor/chess.js/chess.js';
import { Engine } from './engine.js';
import { BoardView } from './board.js';
import * as store from './storage.js';
import { renderReview, addPuzzlesFromGame } from './review.js';
import { Replay } from './replay.js';
import { pickMission, updateMission, missionHtml, userFirstMoves, renderRecords } from './records.js';
import { icon, pieceSvg } from './icons.js';
import { setupTheme } from './theme.js';
import { buildStops, gameCounts } from './stops.js';
import {
  MATE_ALERT_MAX, CHANCE_MIN_GAIN, CHANCE_KEEP, scoreToCp, uciToMove, uciToSan,
  kingEscapeSquares, checkingMoves, other, describeMove, describeUci, candLabel,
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
const THREAT_ANALYSIS = { depth: 12, movetime: 1200, tag: 'turn' }; // 상대 메이트 위협(널 무브) 확인
const CAND_OPACITY = [1, 0.62, 0.36];            // 후보 수 1·2·3순위 화살표 진하기

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const levelName = (i) => LEVELS[i].name.replace(' (기본)', '');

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
  threats: {},     // 엔진 수(ply) -> 그 수로 생긴 메이트 위협 {n, move, moveSan}
  evals: {},       // 내 수(ply) -> { e1: 두기 전 평가, best, e2: 둔 뒤 평가, refute }
  baseline: null,  // 내가 직전에 둔 뒤의 평가(내 기준, cp). 기회 판단 기준점
  mode: 'game',    // 'game' | 'practice'
  threat: null,    // 상대의 메이트 위협 {n, move}
  cand: null,      // 후보 수 { fen, loading, lines }
  tab: 'coach',
};

const play = new Engine('대국 엔진');
const ana = new Engine('분석 엔진');
const replay = new Replay(document.getElementById('view-review'), {
  engine: ana,
  onNewGame: () => newGame(),
  onList: (practice) => openReview(null, practice),
});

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
function plyLabel(fen) { return `${moveNoOf(fen)}수`; }

// ---------- 화면 갱신 ----------

function refreshBoard() {
  const hist = S.chess.history({ verbose: true });
  board.setLastMove(hist[hist.length - 1]);
  board.setCheck(S.chess.inCheck() ? kingSquare(S.chess, S.chess.turn()) : null);
  board.setPosition(S.chess.board());
}

function setStatus(text, over = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('over', over);
}

function setAnaState(text) { $('ana-state').textContent = text; }

function turnStatus() {
  if (S.over) return;
  const mine = S.chess.turn() === S.userColor;
  const check = S.chess.inCheck() ? ' · 체크!' : '';
  setStatus(mine ? `내 차례${check}` : `엔진 차례${check}`);
  renderActs();
}

// ---------- 패널 탭 ----------
function setTab(name) {
  S.tab = name;
  document.querySelectorAll('.seg button').forEach((b) => {
    const on = b.dataset.tab === name;
    b.setAttribute('aria-selected', on);
    if (on) b.querySelector('.dot')?.classList.add('hidden');
  });
  ['coach', 'cand', 'log'].forEach((t) => $(`pane-${t}`).classList.toggle('hidden', t !== name));
}

// 다른 탭을 보고 있을 때 새 소식이 오면 탭에 점을 찍는다
function ping(tab) {
  if (S.tab === tab) return;
  $(`tab-${tab}`).querySelector('.dot')?.classList.remove('hidden');
}

// ---------- 하단 버튼 ----------
function renderActs() {
  const myTurn = S.ready && !S.over && !S.thinking && S.chess.turn() === S.userColor;
  const hint = $('btn-hint');
  const t = S.turn;
  hint.disabled = !t || t.hint >= 3 || S.over;
  hint.innerHTML = `${icon('bulb')}힌트${t && t.hint > 0 ? ` ${Math.min(t.hint, 3)}/3` : ''}`;
  const cand = $('btn-cand');
  const open = !!S.cand;
  cand.disabled = !open && !myTurn;
  cand.classList.toggle('pri', open);
  cand.setAttribute('aria-pressed', open);
  cand.innerHTML = open ? `${icon('x')}닫기` : `${icon('branch')}후보 수`;
  const resign = $('btn-resign');
  resign.disabled = S.over || !S.ready;
  resign.innerHTML = `${icon('flag')}${S.mode === 'practice' ? '포기' : '기권'}`;
}

// ---------- 코치: 알림과 힌트 ----------

function renderCoach() {
  const t = S.turn;
  const alertEl = $('alert');
  const hintEl = $('hint-text');
  const marks = {};
  const arrows = [];
  $('coach-idle').classList.toggle('hidden', !!t || !!S.threat);
  alertEl.classList.toggle('hidden', !t);
  hintEl.classList.toggle('hidden', !t || !t.hint);
  renderActs();
  if (!t) { applyOverlays({}, []); return; }
  alertEl.className = `note ${t.kind}`;
  if (t.kind === 'mate') {
    alertEl.innerHTML = `${pieceSvg('b', 'k', 'kpc')}<div><span class="ttl">${t.n}수 안에 메이트가 있어요</span><span class="sub">수는 직접 찾아보세요. 막히면 아래 힌트를 하나씩 열어 보세요.</span></div>`;
  } else {
    alertEl.innerHTML = `${icon('eye')}<div><span class="ttl">이 국면에 노릴 게 있어요</span><span class="sub">기물 하나 이상을 얻을 수 있는 수가 있어요.</span></div>`;
  }

  const parts = [];
  const step = (n, html) => `<div class="hint-step"><span class="n">${n}</span><div>${html}</div></div>`;
  if (t.kind === 'mate') {
    if (t.hint >= 1) {
      const { king, squares } = kingEscapeSquares(t.fen, other(S.userColor));
      squares.forEach((sq) => { marks[sq] = 'mark-king'; });
      parts.push(step(1, squares.length
        ? `<span class="legend king"></span>상대 킹이 갈 수 있는 칸은 <b>${squares.length}개</b>예요. 이 칸들을 막거나 지키면 킹이 도망갈 곳이 없어요.`
        : `<span class="legend king"></span>상대 킹(${king})은 지금 <b>움직일 칸이 하나도 없어요</b>. 킹을 공격하는 수만 찾으면 돼요.`));
    }
    if (t.hint >= 2) {
      const checks = checkingMoves(t.fen);
      parts.push(step(2, checks.length
        ? `체크부터 전부 확인해 보세요. 지금 둘 수 있는 체크 <b>${checks.length}개</b>:<div class="chips">${checks.map((m) => `<span class="chip">${esc(describeMove(m, false))}</span>`).join('')}</div>`
        : '체크부터 전부 확인해 보세요… 그런데 지금은 둘 수 있는 체크가 없어요. 킹을 가두는 조용한 수가 먼저예요.'));
    }
    if (t.hint >= 3) {
      arrows.push({ from: t.best.slice(0, 2), to: t.best.slice(2, 4) });
      parts.push(step(3, `첫 수는 <b>${esc(describeUci(t.fen, t.best))}</b>. 그다음 수는 다시 스스로 찾아보세요!`));
    }
  } else {
    if (t.hint >= 1) {
      marks[t.best.slice(0, 2)] = 'mark-from';
      parts.push(step(1, '<span class="legend from"></span>표시한 칸의 기물을 잘 보세요.'));
    }
    if (t.hint >= 2) {
      marks[t.best.slice(2, 4)] = 'mark-to';
      parts.push(step(2, '<span class="legend to"></span>그 기물이 노란 칸으로 가면 어떻게 될까요?'));
    }
    if (t.hint >= 3) {
      arrows.push({ from: t.best.slice(0, 2), to: t.best.slice(2, 4) });
      parts.push(step(3, `정답은 <b>${esc(describeUci(t.fen, t.best))}</b>.`));
    }
  }
  hintEl.innerHTML = parts.join('');
  applyOverlays(marks, arrows);
}

// 힌트 표시 + 후보 수 화살표를 합쳐서 판에 그린다
function applyOverlays(marks, arrows) {
  S.hintMarks = marks; S.hintArrows = arrows;
  const a = [...arrows];
  if (S.cand && S.cand.lines && S.cand.fen === S.chess.fen()) {
    // 3순위부터 그려야 1순위가 위에 온다
    S.cand.lines.map((l, i) => ({ from: l.uci.slice(0, 2), to: l.uci.slice(2, 4), rank: i + 1, opacity: CAND_OPACITY[i] })).reverse().forEach((x) => a.push(x));
  }
  board.setMarks({ ...marks });
  board.setArrows(a);
}
function redrawOverlays() { applyOverlays(S.hintMarks || {}, S.hintArrows || []); }

// 상대의 메이트 위협 경고
function renderThreat() {
  const el = $('threat');
  const show = !!S.threat;
  el.classList.toggle('hidden', !show);
  if (show) {
    el.innerHTML = `${icon('alert')}<div><span class="ttl">상대가 메이트를 노리고 있어요</span><span class="sub">그냥 두면 ${S.threat.n}수 안에 메이트당할 수 있어요. 막는 수를 찾아보세요.</span></div>`;
  }
  $('coach-idle').classList.toggle('hidden', !!S.turn || show);
}

// ---------- 이번 판: 이 판에서 받은 알림과 놓친 순간 ----------
const REC_STATUS = {
  found: ['찾음', 'ok'], hinted: ['힌트로 찾음', 'warn'], missed: ['놓침', 'bad'],
  pending: ['확인 중', ''], unknown: ['판정 못 함', ''],
};
function renderLog() {
  const items = [];
  for (const r of S.records) {
    if (r.cont) continue;
    const [label, cls] = REC_STATUS[r.status] || REC_STATUS.unknown;
    const live = r === S.turn;
    items.push({
      ply: r.ply,
      html: `<div class="li"><span class="when">${plyLabel(r.fen)}</span>${r.kind === 'mate' ? `${icon('crown', 'ico sm')}<span>${r.n}수 메이트 알림</span>` : `${icon('eye', 'ico sm')}<span>노릴 기회 알림</span>`}<em class="pill ${live ? '' : cls}">${live ? '지금' : label}</em></div>`,
    });
  }
  for (const [ply, th] of Object.entries(S.threats)) {
    items.push({ ply: +ply, html: `<div class="li"><span class="when">${Math.floor(+ply / 2) + 1}수</span>${icon('alert', 'ico sm')}<span>상대의 ${th.n}수 메이트 위협</span><em class="pill bad">경고</em></div>` });
  }
  items.sort((a, b) => a.ply - b.ply);
  $('log').innerHTML = items.length
    ? items.map((x) => x.html).join('')
    : '<p class="empty">아직 받은 알림이 없어요. 메이트·기회 알림과 상대의 메이트 위협이 여기에 쌓여요.</p>';
}

// ---------- 미션 ----------
function refreshMission(atEnd = false) {
  const el = $('mission');
  if (S.mission) {
    const hist = S.chess.history({ verbose: true });
    const mine = hist.filter((m) => m.color === S.userColor);
    updateMission(S.mission, {
      first: mine.map((m) => m.san),
      chess: S.chess,
      records: S.records,
      userColor: S.userColor,
      castled: mine.some((m) => m.san.startsWith('O-O')),
    }, atEnd);
  }
  el.classList.toggle('hidden', !S.mission);
  el.innerHTML = S.mission ? missionHtml(S.mission) : '';
}

// ---------- 후보 수 3개 ----------
function renderCand() {
  const box = $('cand');
  const c = S.cand;
  if (!c) {
    const myTurn = S.ready && !S.over && !S.thinking && S.chess.turn() === S.userColor;
    box.innerHTML = `<p class="empty">분석 엔진이 고른 좋은 수 3개를 판 위 번호 화살표로 보여 줘요. 평소 안 두던 수도 살펴보세요.</p>
      <div class="cand-foot"><span>${myTurn ? '' : '내 차례에 볼 수 있어요.'}</span><button type="button" id="cand-open" ${myTurn ? '' : 'disabled'}>${icon('branch', 'ico sm')}후보 수 보기</button></div>`;
    box.querySelector('#cand-open').addEventListener('click', toggleCandidates);
  } else if (c.loading) {
    box.innerHTML = '<p class="empty">후보 수를 고르는 중…</p>';
  } else if (!c.lines.length) {
    box.innerHTML = '<p class="empty">둘 수 있는 수가 없어요.</p>';
  } else {
    const top = scoreToCp(c.lines[0].score);
    box.innerHTML = c.lines.map((l, i) => {
      const [label, cls] = candLabel(i, top - scoreToCp(l.score));
      return `<div class="li"><span class="rank-badge" style="opacity:${CAND_OPACITY[i]}">${i + 1}</span><span>${esc(l.text)}</span><em class="pill ${cls}">${label}</em></div>`;
    }).join('') + `<div class="cand-foot"><span>수를 두면 자동으로 사라져요.</span><button type="button" id="cand-close">${icon('x', 'ico sm')}닫기</button></div>`;
    box.querySelector('#cand-close').addEventListener('click', closeCandidates);
  }
  renderActs();
  redrawOverlays();
}

function closeCandidates() {
  ana.cancelTag('cand');
  S.cand = null;
  renderCand();
}

function toggleCandidates() {
  if (S.cand) { closeCandidates(); return; }
  showCandidates();
}

async function showCandidates() {
  if (S.over || S.thinking || S.chess.turn() !== S.userColor) return;
  const fen = S.chess.fen();
  const game = S.gameId;
  const cand = { loading: true, fen };
  S.cand = cand;
  setTab('cand');
  renderCand();
  const res = await ana.search(fen, { depth: 12, movetime: 2000, multipv: 3, tag: 'cand' });
  // 기다리는 동안 닫았거나 수를 뒀으면 버린다
  if (S.cand !== cand || game !== S.gameId || res.cancelled || S.chess.fen() !== fen) return;
  S.candUsed = (S.candUsed || 0) + 1;
  cand.loading = false;
  cand.lines = res.lines.slice(0, 3).filter((l) => l.pv && l.pv[0]).map((l) => ({ uci: l.pv[0], text: describeUci(fen, l.pv[0]), score: l.score }));
  renderCand();
}

function nullMoveFen(fen) {
  const p = fen.split(' ');
  p[1] = p[1] === 'w' ? 'b' : 'w';
  p[3] = '-';
  return p.join(' ');
}

// 내 차례: 상대의 메이트 위협을 먼저 보고, 분석 엔진으로 메이트/기회를 찾는다
async function analyzeTurn() {
  const token = S.token;
  const fen = S.chess.fen();
  const ply = S.chess.history().length;
  setAnaState('분석 중');
  const hist = S.chess.history({ verbose: true });
  const last = hist[hist.length - 1];
  if (S.mode !== 'practice' && last && last.color !== S.userColor && !S.chess.inCheck()) {
    const tr = await ana.search(nullMoveFen(fen), THREAT_ANALYSIS);
    if (token !== S.token || tr.cancelled || S.chess.fen() !== fen || S.over) return;
    const l = tr.lines[0];
    if (l && l.score.type === 'mate' && l.score.value > 0 && l.score.value <= MATE_ALERT_MAX) {
      S.threat = { n: l.score.value, move: l.pv[0], moveSan: uciToSan(nullMoveFen(fen), l.pv[0]) };
      S.threats[ply - 1] = S.threat;
      renderThreat();
      renderLog();
      ping('coach'); ping('log');
    }
  }
  const res = await ana.search(fen, TURN_ANALYSIS);
  if (token !== S.token || res.cancelled || S.chess.fen() !== fen || S.over) return;
  setAnaState('');
  const line = res.lines[0];
  if (!line) return;
  const e1 = scoreToCp(line.score);
  S.evals[ply] = { e1, best: line.pv[0] };
  let kind = null, n = 0;
  if (line.score.type === 'mate' && line.score.value > 0 && line.score.value <= MATE_ALERT_MAX) {
    kind = 'mate'; n = line.score.value;
  } else if (S.baseline !== null && e1 - S.baseline >= CHANCE_MIN_GAIN) {
    kind = 'chance';
  }
  if (!kind) return;
  const prev = S.records[S.records.length - 1];
  const rec = {
    kind, n, fen, ply,
    moveNo: moveNoOf(fen),
    best: line.pv[0],
    bestSan: uciToSan(fen, line.pv[0]),
    e0: S.baseline, e1,
    hint: 0,
    status: 'pending',
    // 메이트 수순을 이어 가는 중에 다시 뜬 알림은 같은 기회로 본다
    cont: !!(prev && prev.kind === 'mate' && kind === 'mate' && prev.status === 'found' && prev.ply === ply - 2),
  };
  S.turn = rec;
  S.records.push(rec);
  renderCoach();
  renderLog();
  ping('coach');
}

// 내가 둔 뒤의 국면을 평가해서 다음 기회 기준점을 만들고, 이번 알림을 맞혔는지 판정한다
async function postAnalyze(fenAfter, rec, ply) {
  const game = S.gameId;
  const res = await ana.search(fenAfter, POST_ANALYSIS);
  if (game !== S.gameId || res.cancelled) return;
  const line = res.lines[0];
  if (!line) return;
  const e2 = -scoreToCp(line.score); // 상대 차례 점수를 내 기준으로
  S.baseline = e2;
  if (S.evals[ply]) { S.evals[ply].e2 = e2; S.evals[ply].refute = line.pv[0]; }
  if (!rec || rec.status !== 'pending') return;
  rec.e2 = e2;
  let ok;
  if (rec.kind === 'mate') ok = line.score.type === 'mate' && line.score.value < 0 && -line.score.value <= rec.n - 1;
  else ok = e2 >= rec.e1 - CHANCE_KEEP;
  rec.status = ok ? (rec.hint >= 3 ? 'hinted' : 'found') : 'missed';
  refreshMission();
  renderLog();
}


// ---------- 대국 흐름 ----------

function userPlies() {
  const hist = S.chess.history({ verbose: true });
  return hist.filter((m) => m.color === S.userColor).length;
}

function checkGameOver() {
  const c = S.chess;
  if (!c.isGameOver()) return false;
  let reason;
  if (c.isCheckmate()) {
    const winner = other(c.turn());
    S.result = winner === S.userColor ? 'win' : 'loss';
    reason = '체크메이트';
  } else {
    S.result = 'draw';
    if (c.isStalemate()) reason = '스테일메이트';
    else if (c.isInsufficientMaterial()) reason = '메이트할 기물 부족';
    else if (c.isThreefoldRepetition()) reason = '같은 국면 3회 반복';
    else if (c.isDrawByFiftyMoves()) reason = '50수 규칙';
    else reason = '무승부 규칙';
  }
  endGame(reason);
  return true;
}

const RESULT_HEAD = { win: '이번 판은 이겼어요', loss: '이번 판은 졌어요', draw: '이번 판은 비겼어요' };

function endGame(reason) {
  S.over = true;
  S.gameId++;
  S.thinking = false;
  S.token++;
  play.cancelAll();
  ana.cancelAll();
  for (const r of S.records) if (r.status === 'pending') r.status = 'unknown';
  S.threat = null;
  S.cand = null;
  S.turn = null;
  renderThreat();
  renderCand();
  renderCoach();
  renderLog();
  setAnaState('');
  $('think').textContent = '';
  board.clearSelection();

  const colorName = (c) => (c === 'w' ? '백' : '흑');
  let text = `${RESULT_HEAD[S.result] || '게임 끝'} · ${reason}`;
  let why;
  if (S.result === 'win' || S.result === 'loss') {
    const winner = S.result === 'win' ? S.userColor : other(S.userColor);
    why = `${colorName(winner)} 승리 · ${reason}`;
  } else why = `무승부 · ${reason}`;
  const actions = [];
  let card;
  if (S.mode === 'game') {
    refreshMission(true);
    const game = saveGame(text);
    const startReview = () => (game ? openReplay(game.id) : openReview(null));
    actions.push([`${icon('play', 'ico sm')}복기 시작`, startReview, true, !game]);
    actions.push([`${icon('plus', 'ico sm')}새 게임`, () => newGame()]);
    const counts = game ? gameCounts(game, buildStops(game)) : { mate: 0, chance: 0, quiz: 0 };
    card = resultCard({
      why, head: RESULT_HEAD[S.result] || '게임 끝',
      stats: [[counts.mate, '놓친 메이트'], [counts.chance, '놓친 기회'], [counts.quiz, '퀴즈']],
      note: game ? '' : '한 수도 두지 않아 기록하지 않았어요.',
      actions,
    });
  } else if (S.mode === 'practice') {
    const win = S.result === 'win';
    finishPuzzle(win);
    text = win ? `성공! ${S.puzzle.n}수 안에 메이트했어요` : `실패 · ${reason}`;
    actions.push([`${icon('restart', 'ico sm')}다시 도전`, () => newGame(S.lastOpts), !win]);
    actions.push([`${icon('puzzle', 'ico sm')}연습장으로`, () => openReview(null, true), win]);
    card = resultCard({
      why: `메이트 연습장 · ${S.puzzle.n}수 메이트`,
      head: win ? '성공했어요!' : '아쉬워요, 실패했어요',
      note: win ? '' : reason,
      actions,
    });
  }
  renderBanner();
  setStatus(text, true);
  renderActs();
  renderOverActions(actions);
  if (card) board.setOverlay(card);
}

// 게임이 끝나면 판을 어둡게 덮는 결과 카드
function resultCard({ why, head, stats, note, actions }) {
  const el = document.createElement('div');
  el.className = 'sheet';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', head);
  el.innerHTML = `<div class="why">${esc(why)}</div><h3>${esc(head)}</h3>
    ${note ? `<p class="why">${esc(note)}</p>` : ''}
    ${stats ? `<div class="stat3">${stats.map(([n, l]) => `<div><b>${n}</b>${l}</div>`).join('')}</div>` : '<div style="height:12px"></div>'}
    <div class="btns"></div>
    <button type="button" class="link sheet-close">판 보기</button>`;
  const box = el.querySelector('.btns');
  // 결과 카드에서는 주 버튼을 오른쪽에 (예: [새 게임] [복기 시작])
  [...actions].sort((a, b) => !!a[2] - !!b[2]).forEach(([label, fn, primary, disabled]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = label;
    if (primary) b.className = 'primary';
    b.disabled = !!disabled;
    b.addEventListener('click', fn);
    box.appendChild(b);
  });
  el.querySelector('.sheet-close').addEventListener('click', () => board.setOverlay(null));
  setTimeout(() => box.querySelector('.primary')?.focus({ preventScroll: true }), 50);
  return el;
}

function renderOverActions(actions) {
  let box = $('over-actions');
  if (!box) {
    box = document.createElement('div');
    box.id = 'over-actions';
    box.className = 'btn-row';
    $('status').after(box);
  }
  box.innerHTML = '';
  box.classList.toggle('hidden', !actions.length);
  for (const [label, fn, primary, disabled] of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = label;
    b.disabled = !!disabled;
    if (primary) b.className = 'primary';
    b.addEventListener('click', fn);
    box.appendChild(b);
  }
}

function cleanRecord(r) {
  const { kind, n, fen, moveNo, ply, best, bestSan, e0, e1, e2, hint, status, cont, played } = r;
  return { kind, n, fen, moveNo, ply, best, bestSan, e0, e1, e2, hint, status, cont, played };
}

function saveGame(text) {
  if (S.saved || userPlies() === 0) return null;
  S.saved = true;
  const game = {
    id: S.startedAt,
    date: S.startedAt,
    startFen: S.startFen || null,
    userColor: S.userColor,
    level: S.level,
    result: S.result,
    resultText: text,
    moves: S.chess.history(),
    records: S.records.map(cleanRecord),
    threats: S.threats,
    evals: S.evals,
    first: userFirstMoves(S.chess.history(), S.userColor),
    mission: S.mission,
    quizzes: [],
  };
  const data = store.load();
  data.games.push(game);
  store.save();
  addPuzzlesFromGame(game);
  S.lastGameId = game.id;
  return game;
}

// 연습장 퍼즐 결과 저장
function finishPuzzle(win) {
  const p = store.load().practice.find((x) => x.id === S.puzzle.id);
  if (!p) return;
  p.lastResult = win ? 'win' : 'fail';
  if (win) p.solved = true;
  store.save();
}

function failPuzzle(reason) {
  if (S.over || S.mode !== 'practice') return;
  S.result = 'fail';
  endGame(reason);
}

function userMove(m) {
  if (S.over || S.thinking || S.chess.turn() !== S.userColor) return;
  const fenBefore = S.chess.fen();
  const ply = S.chess.history().length;
  let mv;
  try {
    mv = S.chess.move({ from: m.from, to: m.to, promotion: m.promotion || 'q' });
  } catch (e) {
    board.clearSelection();
    return;
  }
  const rec = S.turn && S.turn.fen === fenBefore ? S.turn : null;
  if (rec) rec.played = mv.san;
  if (S.evals[ply]) S.evals[ply].played = mv.san;
  S.threat = null;
  S.turn = null;
  ana.cancelTag('turn');
  // 후보 수는 수를 두면 자동으로 닫힌다
  ana.cancelTag('cand');
  S.cand = null;
  renderThreat();
  if (S.tab === 'cand') setTab('coach');
  renderCand();
  setAnaState('');
  renderCoach();
  refreshBoard();
  if (S.chess.isCheckmate() && rec) rec.status = rec.hint >= 3 ? 'hinted' : 'found';
  refreshMission();
  renderLog();
  if (checkGameOver()) return;
  if (S.mode === 'practice') {
    S.puzzleLeft--;
    renderBanner();
    if (S.puzzleLeft <= 0) { failPuzzle(`${S.puzzle.n}수 안에 메이트하지 못했어요`); return; }
  }
  postAnalyze(S.chess.fen(), rec, ply).then(() => {
    if (S.mode === 'practice' && rec && rec.status === 'missed') failPuzzle(`${S.puzzle.n}수 안에 메이트하는 길에서 벗어났어요`);
  });
  engineMove();
}

function engineSearchOpts() {
  // 연습장에서는 상대가 최선의 방어를 한다
  if (S.mode === 'practice') return { depth: 14, movetime: 1500, options: { 'Skill Level': 20 } };
  const lv = LEVELS[S.level];
  return { depth: lv.depth, movetime: lv.movetime, options: { 'Skill Level': lv.skill } };
}

async function engineMove() {
  const token = ++S.token;
  S.thinking = true;
  turnStatus();
  $('think').textContent = '생각 중';
  const started = performance.now();
  const res = await play.search(S.chess.fen(), engineSearchOpts());
  const wait = ENGINE_MIN_DELAY - (performance.now() - started);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  if (token !== S.token || S.over) return;
  S.thinking = false;
  $('think').textContent = '';
  if (!res.bestmove) { checkGameOver(); return; }
  try {
    S.chess.move(uciToMove(res.bestmove));
  } catch (e) {
    setStatus('엔진 수를 적용하지 못했어요. 새 게임을 눌러 주세요.');
    return;
  }
  refreshBoard();
  if (checkGameOver()) return;
  turnStatus();
  renderCand();
  analyzeTurn();
}

function renderBanner() {
  const el = $('mode-banner');
  if (S.mode === 'game') { el.classList.add('hidden'); el.innerHTML = ''; return; }
  el.classList.remove('hidden');
  if (S.over) {
    el.innerHTML = `<b>메이트 연습장</b> · ${S.puzzle.n}수 메이트 퍼즐`;
    return;
  }
  el.innerHTML = `<b>메이트 연습장</b> · ${S.puzzle.n}수 안에 메이트시켜 보세요. 상대는 최선을 다해 막아요. (남은 내 수: ${Math.max(0, S.puzzleLeft)})
    <div class="btn-row"><button type="button" id="bn-retry">${icon('restart', 'ico sm')} 처음부터</button><button type="button" id="bn-list">연습장으로</button></div>`;
  el.querySelector('#bn-retry').addEventListener('click', () => newGame(S.lastOpts));
  el.querySelector('#bn-list').addEventListener('click', () => openReview(null, true));
}

// opts.fen: 특정 국면에서 시작. 이때 내 색은 그 국면의 차례.
// opts.mode: 'game' | 'practice'(메이트 연습장)
function newGame(opts = {}) {
  // 두던 게임을 중간에 버리면 지금까지의 기록만 저장
  if (S.ready && S.mode === 'game' && !S.over && userPlies() >= 2) {
    S.result = 'stopped';
    saveGame('중간에 새 게임을 시작함');
  }
  S.token++;
  S.gameId++;
  play.cancelAll();
  ana.cancelAll();
  play.newGame();
  ana.newGame();
  S.mode = opts.mode || 'game';
  S.lastOpts = opts;
  S.puzzle = opts.puzzle || null;
  S.puzzleLeft = S.puzzle ? S.puzzle.n : 0;
  S.saved = false;
  S.startedAt = Date.now();
  const pick = $('sel-color').value;
  S.level = +$('sel-level').value;
  S.startFen = opts.fen || null;
  S.chess = new Chess(opts.fen || undefined);
  S.userColor = opts.fen ? S.chess.turn() : pick === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : pick;
  S.over = false;
  S.result = '';
  S.thinking = false;
  S.turn = null;
  S.threat = null;
  S.threats = {};
  S.evals = {};
  S.records = [];
  S.cand = null;
  S.mission = S.mode === 'game' ? pickMission(S.userColor) : null;
  S.baseline = opts.fen ? null : 0;
  if (S.puzzle) {
    const p = store.load().practice.find((x) => x.id === S.puzzle.id);
    if (p) { p.attempts = (p.attempts || 0) + 1; store.save(); }
  }
  renderOverActions([]);
  refreshMission();
  renderBanner();
  board.setOrientation(S.userColor);
  board.clearSelection();
  board.setOverlay(null);
  renderThreat();
  renderCand();
  renderCoach();
  renderLog();
  setTab('coach');
  setAnaState('');
  refreshBoard();
  $('name-top').textContent = S.mode === 'practice' ? '엔진 · 최선 방어' : `엔진 · ${levelName(S.level)}`;
  $('name-bottom').textContent = `나 · ${S.userColor === 'w' ? '백' : '흑'}`;
  showView('play');
  if (S.chess.turn() !== S.userColor) engineMove();
  else { turnStatus(); analyzeTurn(); }
}

// ---------- 화면 전환과 복기 ----------

function showView(name) {
  if (name !== 'review' && replay.active) replay.pause();
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  if (name === 'review') renderReviewView();
  if (name === 'records') renderRecords($('view-records'));
}

// 영상 판독식 복기
function openReplay(gameId) {
  const game = store.load().games.find((g) => g.id === gameId);
  if (!game) { openReview(null); return; }
  replay.open(game);
  showView('review');
  window.scrollTo(0, 0);
}

function openReview(gameId, scrollToPractice = false) {
  replay.close();
  if (gameId != null) S.reviewGameId = gameId;
  showView('review');
  if (scrollToPractice) $('practice')?.scrollIntoView({ block: 'start' });
  else window.scrollTo(0, 0);
}

function renderReviewView() {
  if (replay.active) return;
  renderReview($('view-review'), store.load().games.slice(-30), {
    replay: (id) => openReplay(id),
    solve: (p) => newGame({ fen: p.fen, mode: 'practice', puzzle: p }),
    deletePuzzle: (id) => {
      const data = store.load();
      data.practice = data.practice.filter((p) => p.id !== id);
      store.save();
      renderReviewView();
    },
  });
}

function setupControls() {
  setupTheme($('btn-theme'));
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
    // 난이도는 바로 다음 엔진 수부터 적용 (연습장은 항상 최선 방어)
    S.level = +sel.value;
    if (S.mode !== 'practice') $('name-top').textContent = `엔진 · ${levelName(S.level)}`;
  });
  $('sel-color').addEventListener('change', () => store.setSetting('color', $('sel-color').value));
  $('btn-new').innerHTML = `${icon('plus')}새 게임`;
  $('btn-new').addEventListener('click', () => newGame());
  $('btn-resign').addEventListener('click', () => {
    if (S.over || !S.ready) return;
    if (S.mode === 'practice') { failPuzzle('포기했어요'); return; }
    S.result = 'loss';
    endGame('기권');
  });
  $('btn-cand').addEventListener('click', toggleCandidates);
  $('btn-hint').addEventListener('click', () => {
    if (!S.turn || S.turn.hint >= 3) return;
    S.turn.hint++;
    setTab('coach');
    renderCoach();
  });
  document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
  renderActs();
  renderCand();
  renderLog();
}

async function main() {
  setupControls();
  refreshBoard();
  try {
    await Promise.all([play.init(), ana.init()]);
  } catch (e) {
    setStatus(`엔진을 불러오지 못했어요: ${e.message}`);
    return;
  }
  S.ready = true;
  newGame();
}

main();

// 디버그·점검용 (화면에는 드러나지 않음)
window.__app = { S, play, ana, board, newGame, showView, store, endGame, setTab, replay, openReplay };
