import { Chess } from '../vendor/chess.js/chess.js';
import { Engine } from './engine.js';
import { BoardView } from './board.js';
import * as store from './storage.js';
import { renderReview, addPuzzlesFromGame, fmtDate } from './review.js';
import { INTENTS, classifyMove, intentLabel } from './intent.js';
import { pickMission, updateMission, missionHtml, userFirstMoves, renderRecords } from './records.js';
import {
  MATE_ALERT_MAX, CHANCE_MIN_GAIN, CHANCE_KEEP, scoreToCp, uciToMove, uciToSan,
  kingEscapeSquares, checkingMoves, other, pvToSan,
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
const QUIZ_EVERY = 3; // 의도 퀴즈는 엔진 수 3개에 한 번 정도 (메이트 위협 수는 항상)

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
  mode: 'game',    // 'game' | 'retry' | 'practice'
  quiz: null,      // 지금 열린 의도 퀴즈
  quizzes: [],     // 이번 게임 퀴즈 결과
  sinceQuiz: 0,
  threat: null,    // 상대의 메이트 위협 {n, move}
  threatShown: false,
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
  renderCand();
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
  $('coach-idle').classList.toggle('hidden', !!t || !!S.threatShown);
  if (!t) {
    alertEl.classList.add('hidden');
    hintBox.classList.add('hidden');
    applyOverlays({}, []);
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
  applyOverlays(marks, arrows);
}

// 힌트 표시 + 퀴즈 오답 화살표를 합쳐서 판에 그린다
function applyOverlays(marks, arrows) {
  S.hintMarks = marks; S.hintArrows = arrows;
  const m = { ...marks };
  const a = [...arrows];
  const q = S.quiz;
  if (q && q.answered && !q.correct) {
    q.cls.arrows.forEach((x) => a.push({ ...x, color: 'var(--intent)' }));
    m[q.move.to] = m[q.move.to] || 'mark-intent';
  }
  if (S.cand && S.cand.lines && S.cand.fen === S.chess.fen()) {
    S.cand.lines.forEach((l, i) => a.push({ from: l.uci.slice(0, 2), to: l.uci.slice(2, 4), color: CAND_COLORS[i] }));
  }
  board.setMarks(m);
  board.setArrows(a);
}
function redrawOverlays() { applyOverlays(S.hintMarks || {}, S.hintArrows || []); }

// 상대의 메이트 위협 경고
function renderThreat() {
  const el = $('threat');
  const show = !!(S.threat && S.threatShown);
  el.classList.toggle('hidden', !show);
  if (show) {
    el.innerHTML = `⚠ 상대가 메이트를 노리고 있어<span class="sub">그냥 두면 ${S.threat.n}수 안에 메이트당할 수 있어. 막는 수를 찾아봐.</span>`;
  }
  $('coach-idle').classList.toggle('hidden', !!S.turn || show);
}

// 상대 의도 퀴즈
function renderQuiz() {
  const card = $('quiz-card');
  const q = S.quiz;
  card.classList.toggle('hidden', !q);
  if (!q) return;
  const buttons = INTENTS.map((it) => {
    let cls = '';
    if (q.answered) {
      if (it.id === q.cls.main) cls = 'right';
      else if (it.id === q.choice) cls = q.cls.ids.includes(it.id) ? 'right-ish' : 'wrong';
    }
    return `<button type="button" class="quiz-opt ${cls}" data-id="${it.id}" ${q.answered ? 'disabled' : ''}>${it.label}</button>`;
  }).join('');
  let feedback = '';
  if (q.answered) {
    const others = q.cls.ids.filter((id) => id !== q.cls.main);
    if (q.correct && q.choice === q.cls.main) feedback = `<p class="ok-text"><b>정답!</b> ${esc(q.cls.text)}</p>`;
    else if (q.correct) feedback = `<p class="ok-text"><b>맞아!</b> 그 의도도 있어. 다만 더 큰 의도는 <b>${intentLabel(q.cls.main)}</b>: ${esc(q.cls.text)}</p>`;
    else feedback = `<p class="bad-text"><b>아쉬워.</b> 정답은 <b>${intentLabel(q.cls.main)}</b>. ${esc(q.cls.text)} <span class="muted">(보라색 화살표)</span></p>`;
    if (others.length && !(q.correct && q.choice !== q.cls.main)) feedback += `<p class="muted small">함께 들어 있는 의도: ${others.map(intentLabel).join(', ')}</p>`;
  }
  card.innerHTML = `<h2>상대가 왜 이 수를 뒀을까? <span class="chip">${esc(q.move.san)}</span></h2>
    <div class="quiz-opts">${buttons}</div>${feedback}
    ${q.answered ? '' : '<button type="button" class="link small" id="quiz-skip">건너뛰기</button>'}`;
  card.querySelectorAll('.quiz-opt').forEach((b) => b.addEventListener('click', () => answerQuiz(b.dataset.id)));
  card.querySelector('#quiz-skip')?.addEventListener('click', () => answerQuiz(null));
}

function answerQuiz(choice) {
  const q = S.quiz;
  if (!q || q.answered) return;
  q.answered = true;
  q.choice = choice;
  q.correct = !!choice && q.cls.ids.includes(choice);
  if (S.mode === 'game') {
    S.quizzes.push({ moveNo: q.moveNo, san: q.move.san, main: q.cls.main, ids: q.cls.ids, choice, correct: q.correct, skipped: !choice });
  }
  if (!choice) { S.quiz = null; }
  refreshMission();
  // 퀴즈를 낸 동안 미뤄 둔 메이트 위협 경고를 이제 보여 준다
  if (S.threat) S.threatShown = true;
  renderQuiz();
  renderThreat();
  redrawOverlays();
}

// 엔진 수 직후 퀴즈를 낼지 정한다
function maybeQuiz(fenBefore, move, threat) {
  S.sinceQuiz++;
  if (S.mode === 'practice' || !move || move.captured) return;
  const cls = classifyMove(fenBefore, move, threat);
  if (!cls) return;
  // 메이트 위협이 생긴 수는 항상 묻고, 그 밖에는 엔진 수 3개에 한 번 정도
  if (cls.main !== 'mate' && S.sinceQuiz < QUIZ_EVERY) return;
  S.sinceQuiz = 0;
  S.quiz = { move, cls, moveNo: moveNoOf(fenBefore), answered: false };
}

function clearQuizAndThreat() {
  S.quiz = null;
  S.threat = null;
  S.threatShown = false;
  S.cand = null;
  renderQuiz();
  renderThreat();
  renderCand();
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
      quizzes: S.quizzes,
      userColor: S.userColor,
      castled: mine.some((m) => m.san.startsWith('O-O')),
    }, atEnd);
  }
  el.classList.toggle('hidden', !S.mission);
  el.innerHTML = S.mission ? missionHtml(S.mission) : '';
}

// ---------- 후보 수 3개 ----------
function fmtScore(score) {
  if (score.type === 'mate') return score.value > 0 ? `M${score.value}` : `-M${-score.value}`;
  const v = score.value / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
}

const CAND_COLORS = ['#2b8a3e', '#1c7ed6', '#e8590c'];

function renderCand() {
  const btn = $('btn-cand');
  const box = $('cand');
  const myTurn = S.ready && !S.over && !S.thinking && S.chess.turn() === S.userColor;
  btn.disabled = !myTurn || (S.cand && S.cand.loading);
  btn.textContent = S.cand && S.cand.loading ? '후보 수 계산 중…' : '후보 수 3개 보기';
  if (!S.cand || S.cand.loading) { box.innerHTML = ''; redrawOverlays(); return; }
  box.innerHTML = S.cand.lines.length
    ? `<ol class="cand-list">${S.cand.lines.map((l, i) => `<li><span class="cand-dot" style="background:${CAND_COLORS[i]}"></span><b>${esc(l.san)}</b> <span class="muted small">${esc(l.cont)}</span><span class="cand-score">${fmtScore(l.score)}</span></li>`).join('')}</ol>
       <p class="muted small">점수는 내 기준(+면 내가 유리). 평소 안 두던 수도 살펴봐.</p>`
    : '<p class="muted small">둘 수 있는 수가 없어.</p>';
  redrawOverlays();
}

async function showCandidates() {
  if (S.over || S.thinking || S.chess.turn() !== S.userColor) return;
  const fen = S.chess.fen();
  const game = S.gameId;
  S.cand = { loading: true, fen };
  renderCand();
  const res = await ana.search(fen, { depth: 12, movetime: 2000, multipv: 3, tag: 'cand' });
  if (game !== S.gameId || res.cancelled || S.chess.fen() !== fen) return;
  S.candUsed = (S.candUsed || 0) + 1;
  S.cand = {
    fen,
    lines: res.lines.slice(0, 3).map((l) => {
      const san = pvToSan(fen, l.pv, 4);
      return { uci: l.pv[0], san: san[0], cont: san.slice(1).join(' '), score: l.score };
    }),
  };
  renderCand();
}

function nullMoveFen(fen) {
  const p = fen.split(' ');
  p[1] = p[1] === 'w' ? 'b' : 'w';
  p[3] = '-';
  return p.join(' ');
}

// 내 차례: 상대의 메이트 위협·퀴즈를 먼저 보고, 분석 엔진으로 메이트/기회를 찾는다
async function analyzeTurn() {
  const token = S.token;
  const fen = S.chess.fen();
  setAnaState('분석 중…');
  const hist = S.chess.history({ verbose: true });
  const last = hist[hist.length - 1];
  if (S.mode !== 'practice' && last && last.color !== S.userColor) {
    let threat = null;
    if (!S.chess.inCheck()) {
      const tr = await ana.search(nullMoveFen(fen), THREAT_ANALYSIS);
      if (token !== S.token || tr.cancelled || S.chess.fen() !== fen || S.over) return;
      const l = tr.lines[0];
      if (l && l.score.type === 'mate' && l.score.value > 0 && l.score.value <= MATE_ALERT_MAX) {
        threat = { n: l.score.value, move: l.pv[0], moveSan: uciToSan(nullMoveFen(fen), l.pv[0]) };
      }
    }
    S.threat = threat;
    maybeQuiz(last.before, last, threat);
    // 퀴즈가 나오면 위협 경고는 답한 뒤에 (답을 미리 알려 주지 않으려고)
    S.threatShown = !!threat && !S.quiz;
    renderQuiz();
    renderThreat();
  }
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

function userPlies() {
  const hist = S.chess.history({ verbose: true });
  return hist.filter((m) => m.color === S.userColor).length;
}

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
  clearQuizAndThreat();
  S.turn = null;
  renderCoach();
  setAnaState('');
  $('think').textContent = ' ';
  $('btn-resign').disabled = true;
  board.clearSelection();

  const actions = [];
  if (S.mode === 'game') {
    refreshMission(true);
    saveGame(text);
    actions.push(['복기 보기 →', () => openReview(S.lastGameId), true]);
    actions.push(['새 게임', () => newGame()]);
  } else if (S.mode === 'retry') {
    actions.push(['복기로 돌아가기', () => openReview(S.retryFrom), true]);
    actions.push(['이 국면 다시', () => newGame(S.lastOpts)]);
  } else if (S.mode === 'practice') {
    const win = S.result === 'win';
    finishPuzzle(win);
    if (win) text = `성공! ${S.puzzle.n}수 안에 메이트했어 🎉`;
    else if (!text.startsWith('실패')) text = `실패 — ${text}`;
    actions.push(['다시 도전', () => newGame(S.lastOpts), !win]);
    actions.push(['연습장으로', () => openReview(null, true), win]);
  }
  renderBanner();
  setStatus(text, true);
  renderOverActions(actions);
}

function renderOverActions(actions) {
  const box = $('over-actions');
  box.innerHTML = '';
  box.classList.toggle('hidden', !actions.length);
  for (const [label, fn, primary] of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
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
  if (S.saved || userPlies() === 0) return;
  S.saved = true;
  const game = {
    id: S.startedAt,
    date: S.startedAt,
    userColor: S.userColor,
    level: S.level,
    result: S.result,
    resultText: text,
    moves: S.chess.history(),
    records: S.records.map(cleanRecord),
    first: userFirstMoves(S.chess.history(), S.userColor),
    mission: S.mission,
    quizzes: S.quizzes,
  };
  const data = store.load();
  data.games.push(game);
  store.save();
  addPuzzlesFromGame(game);
  S.lastGameId = game.id;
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
  endGame(`실패 — ${reason}`);
}

function userMove(m) {
  if (S.over || S.thinking || S.chess.turn() !== S.userColor) return;
  const fenBefore = S.chess.fen();
  let mv;
  try {
    mv = S.chess.move({ from: m.from, to: m.to, promotion: m.promotion || 'q' });
  } catch (e) {
    board.clearSelection();
    return;
  }
  const rec = S.turn && S.turn.fen === fenBefore ? S.turn : null;
  if (rec) rec.played = mv.san;
  if (S.quiz && !S.quiz.answered && S.mode === 'game') {
    S.quizzes.push({ moveNo: S.quiz.moveNo, san: S.quiz.move.san, main: S.quiz.cls.main, ids: S.quiz.cls.ids, choice: null, correct: false, skipped: true });
  }
  clearQuizAndThreat();
  S.turn = null;
  ana.cancelTag('turn');
  ana.cancelTag('cand');
  S.cand = null;
  renderCand();
  setAnaState('');
  renderCoach();
  refreshBoard();
  if (S.chess.isCheckmate() && rec) rec.status = rec.hint >= 3 ? 'hinted' : 'found';
  refreshMission();
  if (checkGameOver()) return;
  if (S.mode === 'practice') {
    S.puzzleLeft--;
    renderBanner();
    if (S.puzzleLeft <= 0) { failPuzzle(`${S.puzzle.n}수 안에 메이트하지 못했어`); return; }
  }
  postAnalyze(S.chess.fen(), rec).then(() => {
    if (S.mode === 'practice' && rec && rec.status === 'missed') failPuzzle(`${S.puzzle.n}수 안에 메이트하는 길에서 벗어났어`);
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
  $('think').textContent = '생각 중…';
  const started = performance.now();
  const res = await play.search(S.chess.fen(), engineSearchOpts());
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

function renderBanner() {
  const el = $('mode-banner');
  if (S.mode === 'game') { el.classList.add('hidden'); el.innerHTML = ''; return; }
  el.classList.remove('hidden');
  if (S.over) {
    el.innerHTML = S.mode === "retry" ? `<b>복기 다시 두기</b> · ${esc(S.retryLabel || "")} 국면` : `<b>메이트 연습장</b> · ♚ ${S.puzzle.n}수 메이트 퍼즐`;
    return;
  }
  if (S.mode === "retry") {
    el.innerHTML = `<b>복기 다시 두기</b> · ${esc(S.retryLabel || '')} 국면부터 다시 둬 봐. 이 판은 기록에 남지 않아.
      <div class="row buttons"><button type="button" id="bn-back">복기로 돌아가기</button></div>`;
    el.querySelector('#bn-back').addEventListener('click', () => openReview(S.retryFrom));
  } else {
    el.innerHTML = `<b>메이트 연습장</b> · ♚ ${S.puzzle.n}수 안에 메이트시켜 봐. 상대는 최선을 다해 막아. (남은 내 수: ${Math.max(0, S.puzzleLeft)})
      <div class="row buttons"><button type="button" id="bn-retry">처음부터</button><button type="button" id="bn-list">연습장으로</button></div>`;
    el.querySelector('#bn-retry').addEventListener('click', () => newGame(S.lastOpts));
    el.querySelector('#bn-list').addEventListener('click', () => openReview(null, true));
  }
}

// opts.fen: 특정 국면에서 시작. 이때 내 색은 그 국면의 차례.
// opts.baseline: 그 국면 직전의 평가(기회 알림 기준점)
// opts.mode: 'game' | 'retry'(복기 다시 두기, 기록 안 남김) | 'practice'(메이트 연습장)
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
  S.retryFrom = opts.retryFrom ?? null;
  S.retryLabel = opts.label || '';
  S.saved = false;
  S.startedAt = Date.now();
  const pick = $('sel-color').value;
  S.level = +$('sel-level').value;
  S.startFen = opts.fen || null;
  S.chess = new Chess(opts.fen || undefined);
  for (const m of opts.moves || []) S.chess.move(m);
  S.userColor = opts.userColor || (opts.fen ? S.chess.turn() : pick === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : pick);
  S.over = false;
  S.result = '';
  S.thinking = false;
  S.turn = null;
  S.quizzes = [];
  S.sinceQuiz = 1;
  clearQuizAndThreat();
  S.records = [];
  S.mission = S.mode === 'game' ? pickMission(S.userColor) : null;
  S.cand = null;
  renderCand();
  S.baseline = opts.baseline ?? (opts.fen ? null : 0);
  if (S.puzzle) {
    const p = store.load().practice.find((x) => x.id === S.puzzle.id);
    if (p) { p.attempts = (p.attempts || 0) + 1; store.save(); }
  }
  $('btn-resign').disabled = false;
  renderOverActions([]);
  refreshMission();
  renderBanner();
  board.setOrientation(S.userColor);
  board.clearSelection();
  renderCoach();
  setAnaState('');
  refreshBoard();
  $('name-top').textContent = S.mode === 'practice' ? '엔진 · 최선 방어' : `엔진 · ${LEVELS[S.level].name.replace(' (기본)', '')}`;
  $('name-bottom').textContent = `나 (${S.userColor === 'w' ? '백' : '흑'})`;
  showView('play');
  if (S.chess.turn() !== S.userColor) engineMove();
  else { turnStatus(); analyzeTurn(); }
}

// ---------- 화면 전환과 복기 ----------

function showView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  if (name === 'review') renderReviewView();
  if (name === 'records') renderRecords($('view-records'));
}

function openReview(gameId, scrollToPractice = false) {
  if (gameId != null) S.reviewGameId = gameId;
  showView('review');
  if (scrollToPractice) $('practice')?.scrollIntoView({ block: 'start' });
  else window.scrollTo(0, 0);
}

function renderReviewView() {
  const games = store.load().games;
  let game = games.find((g) => g.id === S.reviewGameId) || games[games.length - 1] || null;
  const extras = { missionHtml: game && game.mission ? `<div class="card"><h2>미션</h2>${missionHtml(game.mission)}</div>` : '' };
  renderReview($('view-review'), game, games.slice(-30), {
    selectGame: (id) => { S.reviewGameId = id; renderReviewView(); },
    retry: (rec, g) => newGame({
      fen: rec.fen, baseline: rec.e0, mode: 'retry', retryFrom: g.id,
      label: `${fmtDate(g.date)} 게임 ${rec.moveNo}수`,
    }),
    solve: (p) => newGame({ fen: p.fen, mode: 'practice', puzzle: p }),
    deletePuzzle: (id) => {
      const data = store.load();
      data.practice = data.practice.filter((p) => p.id !== id);
      store.save();
      renderReviewView();
    },
  }, extras);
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
    // 난이도는 바로 다음 엔진 수부터 적용 (연습장은 항상 최선 방어)
    S.level = +sel.value;
    if (S.mode !== 'practice') $('name-top').textContent = `엔진 · ${LEVELS[S.level].name.replace(' (기본)', '')}`;
  });
  $('sel-color').addEventListener('change', () => store.setSetting('color', $('sel-color').value));
  $('btn-new').addEventListener('click', () => newGame());
  $('btn-resign').addEventListener('click', () => {
    if (S.over) return;
    if (S.mode === 'practice') { failPuzzle('포기했어'); return; }
    S.result = 'loss';
    endGame('기권했어. 다음 판에서 다시!');
  });
  $('btn-flip').addEventListener('click', () => board.setOrientation(board.orientation === 'w' ? 'b' : 'w'));
  $('btn-cand').addEventListener('click', showCandidates);
  $('btn-hint').addEventListener('click', () => {
    if (!S.turn || S.turn.hint >= 3) return;
    S.turn.hint++;
    renderCoach();
  });
  document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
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
window.__app = { S, play, ana, board, newGame, showView, store };
