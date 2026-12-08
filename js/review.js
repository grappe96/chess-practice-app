// 게임 끝 복기 화면과 메이트 연습장 목록
import * as store from './storage.js';
import { intentLabel } from './intent.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

export const RESULT_LABEL = { win: '승', loss: '패', draw: '무', stopped: '중단' };
const STATUS_LABEL = {
  missed: ['놓침', 'bad'],
  hinted: ['힌트로 찾음', 'mid'],
  found: ['찾음', 'ok'],
  unknown: ['판정 못 함', 'mid'],
  pending: ['판정 못 함', 'mid'],
};

export function fmtDate(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function moveLabel(r) {
  const black = r.fen.split(' ')[1] === 'b';
  return `${r.moveNo}${black ? '…' : '.'}`;
}

function recTitle(r) {
  if (r.kind === 'mate') return `♚ ${r.n}수 메이트`;
  const gain = r.e0 == null ? null : Math.round((r.e1 - r.e0) / 100);
  return `👀 기회${gain ? ` (약 +${gain}점)` : ''}`;
}

// 리뷰 화면에 보여 줄 알림 기록 (메이트 수순 중간에 다시 뜬 알림은 뺀다)
export function reviewItems(game) {
  return (game.records || []).filter((r) => !r.cont);
}

// handlers: { retry(rec, game), solve(puzzle), deletePuzzle(id) }
export function renderReview(root, game, games, handlers, extras = {}) {
  const parts = [];
  if (!game) {
    root.innerHTML = '<div class="card"><p class="muted">아직 끝난 게임이 없어. 한 판 두고 오면 여기서 놓친 메이트와 기회를 다시 볼 수 있어.</p></div>';
    renderPractice(root, handlers, true);
    return;
  }
  const items = reviewItems(game);
  const missed = items.filter((r) => r.status === 'missed');
  const others = items.filter((r) => r.status !== 'missed');
  const options = games.slice().reverse().map((g) =>
    `<option value="${g.id}" ${g.id === game.id ? 'selected' : ''}>${fmtDate(g.date)} · ${g.userColor === 'w' ? '백' : '흑'} · ${RESULT_LABEL[g.result] || g.result} · ${Math.ceil(g.moves.length / 2)}수</option>`).join('');

  parts.push(`<div class="card">
    <div class="row"><h2>게임 끝 복기</h2><select id="rv-game" aria-label="복기할 게임">${options}</select></div>
    <p class="rv-summary">${esc(game.resultText || '')}</p>
    <div class="stats">
      <div class="stat"><b>${items.filter((r) => r.kind === 'mate').length}</b><span>메이트 알림</span></div>
      <div class="stat"><b>${items.filter((r) => r.kind === 'chance').length}</b><span>기회 알림</span></div>
      <div class="stat"><b>${items.filter((r) => r.status === 'found').length}</b><span>스스로 찾음</span></div>
      <div class="stat"><b>${missed.length}</b><span>놓침</span></div>
    </div>
  </div>`);

  const li = (r, i) => {
    const [label, cls] = STATUS_LABEL[r.status] || STATUS_LABEL.unknown;
    return `<li class="rv-item">
      <div class="rv-main">
        <span class="rv-move">${moveLabel(r)}</span>
        <span class="rv-title">${recTitle(r)}</span>
        <span class="badge ${cls}">${label}</span>
      </div>
      <div class="rv-sub">${r.played ? `내가 둔 수: <b>${esc(r.played)}</b> · ` : ''}<button type="button" class="link rv-answer" data-i="${i}">정답 보기</button><span class="rv-ans hidden" id="rv-ans-${i}">정답: <b>${esc(r.bestSan)}</b></span></div>
      <button type="button" class="rv-retry" data-i="${i}">이 국면에서 다시 두기</button>
    </li>`;
  };
  const ordered = [...missed, ...others];
  parts.push(`<div class="card">
    <h2>놓친 메이트·기회</h2>
    ${ordered.length ? `<ol class="rv-list">${ordered.map((r) => li(r, items.indexOf(r))).join('')}</ol>`
      : '<p class="muted">이번 게임에서는 메이트·기회 알림이 없었어.</p>'}
  </div>`);

  parts.push(quizSection(game));
  if (extras.missionHtml) parts.push(extras.missionHtml);

  root.innerHTML = parts.join('');
  root.querySelector('#rv-game').addEventListener('change', (e) => handlers.selectGame(+e.target.value));
  root.querySelectorAll('.rv-retry').forEach((b) => b.addEventListener('click', () => handlers.retry(items[+b.dataset.i], game)));
  root.querySelectorAll('.rv-answer').forEach((b) => b.addEventListener('click', () => {
    b.classList.add('hidden');
    root.querySelector(`#rv-ans-${b.dataset.i}`).classList.remove('hidden');
  }));
  renderPractice(root, handlers, false);
}

export function renderPractice(root, handlers) {
  const list = store.load().practice;
  const card = document.createElement('div');
  card.className = 'card';
  card.id = 'practice';
  const solved = list.filter((p) => p.solved).length;
  card.innerHTML = `<h2>메이트 연습장 <span class="muted small">${list.length}개 · 푼 것 ${solved}개</span></h2>
    ${list.length ? '' : '<p class="muted">놓친 메이트 국면이 여기에 자동으로 모여. 아직은 비어 있어.</p>'}
    <ol class="pz-list">${list.slice().reverse().map((p) => `<li class="pz-item">
      <span class="pz-title">♚ ${p.n}수 메이트 <span class="muted small">${fmtDate(p.date)} 게임 ${p.moveNo}수 · ${p.fen.split(' ')[1] === 'w' ? '백' : '흑'} 차례</span></span>
      <span class="badge ${p.solved ? 'ok' : 'mid'}">${p.solved ? '풀었음' : `도전 ${p.attempts || 0}번`}</span>
      <button type="button" class="pz-solve primary" data-id="${p.id}">${p.solved ? '다시 풀기' : '풀기'}</button>
      <button type="button" class="pz-del link" data-id="${p.id}" title="연습장에서 빼기">빼기</button>
    </li>`).join('')}</ol>`;
  root.appendChild(card);
  card.querySelectorAll('.pz-solve').forEach((b) => b.addEventListener('click', () => {
    const p = store.load().practice.find((x) => x.id === b.dataset.id);
    if (p) handlers.solve(p);
  }));
  card.querySelectorAll('.pz-del').forEach((b) => b.addEventListener('click', () => handlers.deletePuzzle(b.dataset.id)));
}

// 놓친(또는 정답을 보고서야 찾은) 메이트 국면을 연습장에 넣는다
export function addPuzzlesFromGame(game) {
  const data = store.load();
  let added = 0;
  for (const r of reviewItems(game)) {
    if (r.kind !== 'mate' || !(r.status === 'missed' || r.status === 'hinted')) continue;
    if (data.practice.some((p) => p.fen === r.fen)) continue;
    data.practice.push({
      id: `${game.id}-${r.ply}`,
      fen: r.fen, n: r.n, best: r.best, bestSan: r.bestSan,
      date: game.date, moveNo: r.moveNo, gameId: game.id,
      attempts: 0, solved: false,
    });
    added++;
  }
  if (added) store.save();
  return added;
}

function quizSection(game) {
  const qs = game.quizzes || [];
  if (!qs.length) return '<div class="card"><h2>상대 의도 퀴즈</h2><p class="muted">이번 게임에서는 퀴즈가 없었어.</p></div>';
  const answered = qs.filter((q) => !q.skipped);
  const right = qs.filter((q) => q.correct).length;
  const rows = qs.map((q) => `<div class="quiz-row">
      <span class="rv-move">${q.moveNo}수</span><span class="chip">${esc(q.san)}</span>
      <span class="badge ${q.skipped ? 'mid' : q.correct ? 'ok' : 'bad'}">${q.skipped ? '건너뜀' : q.correct ? '정답' : '오답'}</span>
      <span class="small">정답: ${intentLabel(q.main)}${q.choice && !q.correct ? ` · 내 답: ${intentLabel(q.choice)}` : ''}</span>
    </div>`).join('');
  return `<div class="card"><h2>상대 의도 퀴즈 <span class="muted small">${qs.length}문제 · 답한 ${answered.length}개 중 ${right}개 정답</span></h2>${rows}</div>`;
}
