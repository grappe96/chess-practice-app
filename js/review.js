// 복기 목록(끝난 게임)과 메이트 연습장 목록
import * as store from './storage.js';
import { icon } from './icons.js';
import { buildStops, STOP_KINDS } from './stops.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

export const RESULT_LABEL = { win: '승', loss: '패', draw: '무', stopped: '중단' };

export function fmtDate(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 멈춤 종류 표시: 색과 모양을 함께 (색만으로 구분하지 않게)
export function stopMark(kind) {
  return `<i class="mk ${kind} solo" aria-hidden="true"></i>`;
}

// 기록 화면에서 쓰는 알림 목록 (메이트 수순 중간에 다시 뜬 알림은 뺀다)
export function reviewItems(game) {
  return (game.records || []).filter((r) => !r.cont);
}

// handlers: { replay(gameId), solve(puzzle), deletePuzzle(id) }
export function renderReview(root, games, handlers) {
  const list = games.slice().reverse();
  const rows = list.map((g) => {
    let stops = [];
    try { stops = buildStops(g); } catch (e) { stops = []; }
    const kinds = Object.keys(STOP_KINDS).map((k) => [k, stops.filter((s) => s.kind === k).length]).filter(([, n]) => n);
    const reviewed = g.review ? ' <span class="pill ok">복기함</span>' : '';
    return `<li>
      <span class="ttl">${fmtDate(g.date)} · ${g.userColor === 'w' ? '백' : '흑'} · ${RESULT_LABEL[g.result] || esc(g.result)} · ${Math.ceil((g.moves || []).length / 2)}수${reviewed}
        <span class="mut">${kinds.length ? kinds.map(([k, n]) => `${stopMark(k)} ${STOP_KINDS[k].label} ${n}`).join(' · ') : '멈출 곳 없음'}</span></span>
      <button type="button" class="${g === list[0] ? 'primary' : ''}" data-replay="${g.id}">${icon('play', 'ico sm')}복기 시작</button>
    </li>`;
  }).join('');
  root.innerHTML = `<div class="card">
    <h2>${icon('play')}복기 <span class="mut">처음부터 한 수씩 다시 보고, 놓친 순간에서 멈춰 직접 두어 봐요</span></h2>
    ${list.length ? `<ol class="game-list">${rows}</ol>` : '<p class="empty">아직 끝난 게임이 없어요. 한 판 두고 오면 여기서 다시 볼 수 있어요.</p>'}
  </div>`;
  root.querySelectorAll('[data-replay]').forEach((b) => b.addEventListener('click', () => handlers.replay(+b.dataset.replay)));
  renderPractice(root, handlers);
}

export function renderPractice(root, handlers) {
  const list = store.load().practice;
  const card = document.createElement('div');
  card.className = 'card';
  card.id = 'practice';
  const solved = list.filter((p) => p.solved).length;
  card.innerHTML = `<h2>${icon('puzzle')}메이트 연습장 <span class="mut">${list.length}개 · 푼 것 ${solved}개</span></h2>
    ${list.length ? '' : '<p class="empty">놓친 메이트 국면이 여기에 자동으로 모여요. 아직은 비어 있어요.</p>'}
    <ol class="pz-list">${list.slice().reverse().map((p) => `<li>
      <span class="ttl">${p.n}수 메이트 <span class="mut">${fmtDate(p.date)} 게임 ${p.moveNo}수 · ${p.fen.split(' ')[1] === 'w' ? '백' : '흑'} 차례</span></span>
      <span class="pill ${p.solved ? 'ok' : ''}">${p.solved ? '풀었음' : `도전 ${p.attempts || 0}번`}</span>
      <button type="button" class="pz-solve ${p.solved ? '' : 'primary'}" data-id="${p.id}">${p.solved ? '다시 풀기' : '풀기'}</button>
      <button type="button" class="pz-del icon-btn" data-id="${p.id}" title="연습장에서 빼기" aria-label="연습장에서 빼기">${icon('trash', 'ico sm')}</button>
    </li>`).join('')}</ol>`;
  root.appendChild(card);
  card.querySelectorAll('.pz-solve').forEach((b) => b.addEventListener('click', () => {
    const p = store.load().practice.find((x) => x.id === b.dataset.id);
    if (p) handlers.solve(p);
  }));
  card.querySelectorAll('.pz-del').forEach((b) => b.addEventListener('click', () => handlers.deletePuzzle(b.dataset.id)));
}

function puzzleFrom(game, r) {
  return {
    id: `${game.id}-${r.ply}`,
    fen: r.fen, n: r.n, best: r.best, bestSan: r.bestSan,
    date: game.date, moveNo: r.moveNo, gameId: game.id,
    attempts: 0, solved: false,
  };
}

// 놓친(또는 정답을 보고서야 찾은) 메이트 국면을 연습장에 넣는다
export function addPuzzlesFromGame(game) {
  const data = store.load();
  let added = 0;
  for (const r of reviewItems(game)) {
    if (r.kind !== 'mate' || !(r.status === 'missed' || r.status === 'hinted')) continue;
    if (data.practice.some((p) => p.fen === r.fen)) continue;
    data.practice.push(puzzleFrom(game, r));
    added++;
  }
  if (added) store.save();
  return added;
}

// 복기에서 못 푼 메이트가 연습장에 없으면(빼 버렸으면) 다시 넣는다
export function ensurePuzzle(game, stop, fen) {
  const data = store.load();
  if (data.practice.some((p) => p.fen === fen)) return;
  data.practice.push(puzzleFrom(game, { fen, n: stop.n, best: stop.best, bestSan: '', moveNo: +fen.split(' ')[5] || 1, ply: stop.at }));
  store.save();
}
