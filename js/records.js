// 내 기록 화면 + 다른 길 미션
import * as store from './storage.js';
import { icon } from './icons.js';
import { Chess } from '../vendor/chess.js/chess.js';
import { describeMove } from './coach.js';
import { fmtDate, RESULT_LABEL, reviewItems } from './review.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
export const FIRST_MOVES_KEPT = 3; // 게임마다 내 처음 몇 수를 저장할지
const CHART_GAMES = 10;            // 변화 그래프에 보여 줄 최근 게임 수

// 게임 기록에서 내가 둔 처음 N수
export function userFirstMoves(moves, userColor, n = FIRST_MOVES_KEPT) {
  const start = userColor === 'w' ? 0 : 1;
  const out = [];
  for (let i = start; i < moves.length && out.length < n; i += 2) out.push(moves[i]);
  return out;
}

function topCounts(list, k = 5) {
  const m = new Map();
  for (const x of list) m.set(x, (m.get(x) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, k);
}

// 기보 기호(SAN) 대신 쉬운 말로 보여 주려고, 게임을 다시 두어 내 수를 말로 바꾼다
const WORDS = new Map();
function wordsOf(g) {
  try {
    const c = new Chess(g.startFen || undefined);
    const out = [];
    for (const san of g.moves || []) {
      const m = c.move(san);
      if (m.color === g.userColor) { out.push(describeMove(m, false)); WORDS.set(m.san, WORDS.get(m.san) || describeMove(m, false)); }
      if (out.length >= FIRST_MOVES_KEPT) break;
    }
    return out;
  } catch (e) { return []; }
}
const word = (san) => WORDS.get(san) || san;

function gamesOf(color) {
  // 처음 몇 수를 따로 저장하기 전에 남은 기록은 기보에서 다시 뽑는다
  return store.load().games
    .filter((g) => g.userColor === color)
    .map((g) => ({ ...g, first: g.first || userFirstMoves(g.moves || [], g.userColor), words: wordsOf(g) }))
    .filter((g) => g.first.length);
}

export function favoriteFirst(color) {
  const t = topCounts(gamesOf(color).map((g) => g.first[0]), 1)[0];
  return t ? { san: t[0], count: t[1] } : null;
}

function favoriteSecond(color) {
  const t = topCounts(gamesOf(color).filter((g) => g.first.length > 1).map((g) => g.first[1]), 1)[0];
  return t ? { san: t[0], count: t[1] } : null;
}

// ---------- 미션 ----------
// 각 미션: { id, text, check(ctx) -> true(성공)/false(실패 확정)/null(진행 중), atEnd(ctx) -> bool }
// ctx: { first: [내 수 SAN...], fen 대신 chess, quizzes, userColor }
const MINOR_HOME = { w: { n: ['b1', 'g1'], b: ['c1', 'f1'] }, b: { n: ['b8', 'g8'], b: ['c8', 'f8'] } };

export function pickMission(userColor) {
  const fav = favoriteFirst(userColor);
  const fav2 = favoriteSecond(userColor);
  const pool = [];
  if (fav) {
    pool.push({ id: 'new-first', w: 3, text: `평소 첫 수(${word(fav.san)}) 말고 다른 수로 시작하기`, avoid: fav.san });
  }
  if (fav2) pool.push({ id: 'new-second', w: 1, text: `평소 두 번째 수(${word(fav2.san)}) 말고 다른 수 두기`, avoid: fav2.san });
  pool.push({ id: 'develop', w: 1, text: '10수 안에 나이트 2개와 비숍 2개를 모두 꺼내기' });
  pool.push({ id: 'castle', w: 1, text: '10수 안에 캐슬링하기' });
  pool.push({ id: 'find', w: 1, text: '메이트·기회 알림이 뜨면 힌트 없이 1번 찾기' });
  const total = pool.reduce((s, x) => s + x.w, 0);
  let r = Math.random() * total;
  const m = pool.find((x) => (r -= x.w) < 0) || pool[0];
  return { id: m.id, text: m.text, avoid: m.avoid || null, status: 'active' };
}

// 내 수를 둘 때마다 / 퀴즈에 답할 때마다 / 게임 끝에 부른다
export function updateMission(mission, ctx, atEnd = false) {
  if (!mission || mission.status !== 'active') return mission;
  const { first, chess, userColor } = ctx;
  const n = first.length;
  let res = null;
  switch (mission.id) {
    case 'new-first':
      if (n >= 1) res = first[0] !== mission.avoid;
      break;
    case 'new-second':
      if (n >= 2) res = first[1] !== mission.avoid;
      break;
    case 'develop': {
      const home = MINOR_HOME[userColor];
      const left = [...home.n.map((sq) => [sq, 'n']), ...home.b.map((sq) => [sq, 'b'])]
        .filter(([sq, t]) => { const pc = chess.get(sq); return pc && pc.type === t && pc.color === userColor; });
      if (!left.length && n <= 10) res = true;
      else if (n >= 10) res = false;
      break;
    }
    case 'castle':
      if (ctx.castled && n <= 10) res = true;
      else if (n >= 10) res = false;
      break;
    case 'find':
      if ((ctx.records || []).some((r) => !r.cont && r.status === 'found')) res = true;
      break;
    case 'quiz': // 예전 기록용 (퀴즈는 이제 복기에서 냄)
      if ((ctx.quizzes || []).filter((q) => q.correct).length >= 2) res = true;
      break;
    default:
  }
  if (res === null && atEnd) res = false;
  if (res !== null) mission.status = res ? 'success' : 'fail';
  return mission;
}

export function missionHtml(mission) {
  if (!mission) return '';
  const label = { active: ['진행 중', ''], success: ['성공', 'ok'], fail: ['실패', 'bad'] }[mission.status];
  return `<div class="mission-line">${icon('target', 'ico sm')}<span class="txt">${esc(mission.text)}</span><span class="pill ${label[1]}">${label[0]}</span></div>`;
}

// ---------- 내 기록 화면 ----------

function opportunityStats(g) {
  const items = reviewItems(g).filter((r) => ['found', 'hinted', 'missed'].includes(r.status));
  return { found: items.filter((r) => r.status === 'found').length, total: items.length };
}

function quizStats(g) {
  const qs = (g.quizzes || []).filter((q) => !q.skipped);
  return { right: qs.filter((q) => q.correct).length, total: qs.length };
}

const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);

function barChart(title, rows, emptyText) {
  // rows: [{ label, value(0~100|null), detail }]
  const data = rows.filter((r) => r.value !== null);
  if (!data.length) return `<div class="chart"><h3>${title}</h3><p class="mut small">${emptyText}</p></div>`;
  const bars = rows.map((r) => {
    const tip = r.value === null ? `${r.label}: 해당 없음` : `${r.label}: ${r.value}% (${r.detail})`;
    return `<div class="bar-col" tabindex="0" aria-label="${esc(tip)}">
      <div class="bar-track">${r.value === null ? '<span class="bar-na">–</span>' : `<div class="bar" style="height:${Math.max(r.value, 2)}%"></div>`}</div>
      <span class="bar-x">${esc(r.short)}</span>
      <span class="tip">${esc(tip)}</span>
    </div>`;
  }).join('');
  const table = `<details class="small"><summary>표로 보기</summary><table class="tbl"><thead><tr><th>게임</th><th>비율</th><th>내용</th></tr></thead><tbody>${
    rows.map((r) => `<tr><td>${esc(r.label)}</td><td>${r.value === null ? '–' : `${r.value}%`}</td><td>${esc(r.detail)}</td></tr>`).join('')}</tbody></table></details>`;
  return `<div class="chart"><h3>${title}</h3>
    <div class="bars" role="img" aria-label="${title}">
      <div class="y-axis"><span>100%</span><span>50%</span><span>0%</span></div>
      <div class="plot">${bars}</div>
    </div>${table}</div>`;
}

export function renderRecords(root) {
  const games = store.load().games;
  if (!games.length) {
    root.innerHTML = '<div class="card"><h2>내 기록</h2><p class="empty">아직 저장된 게임이 없어요. 몇 판 두고 나면 자주 두는 첫 수, 기회 발견 비율, 퀴즈 정답률이 여기에 모여요.</p></div>';
    return;
  }
  const res = { win: 0, draw: 0, loss: 0, stopped: 0 };
  games.forEach((g) => { res[g.result] = (res[g.result] || 0) + 1; });
  let oF = 0, oT = 0, qR = 0, qT = 0, mS = 0, mT = 0;
  for (const g of games) {
    const o = opportunityStats(g); oF += o.found; oT += o.total;
    const q = quizStats(g); qR += q.right; qT += q.total;
    if (g.mission) { mT++; if (g.mission.status === 'success') mS++; }
  }

  const topList = (entries, total) => entries.length
    ? `<ol class="top-list">${entries.map(([san, c]) => `<li><span class="chip">${esc(word(san))}</span><span class="top-bar"><span style="width:${Math.round((c / total) * 100)}%"></span></span><span class="mut small">${c}번</span></li>`).join('')}</ol>`
    : '<p class="mut small">아직 없음</p>';
  const wG = gamesOf('w'), bG = gamesOf('b');
  const seq = [...wG, ...bG].filter((g) => g.first.length >= 3).map((g) => `${g.userColor === 'w' ? '백' : '흑'}: ${g.words.slice(0, 3).join(' → ')}`);

  const recent = games.slice(-CHART_GAMES);
  const rowsOf = (fn) => recent.map((g, i) => {
    const s = fn(g);
    return { label: `${fmtDate(g.date)} (${RESULT_LABEL[g.result] || g.result})`, short: `${games.length - recent.length + i + 1}`, value: pct(s.a, s.b), detail: s.b ? `${s.a}/${s.b}` : '없음' };
  });

  root.innerHTML = `
  <div class="card">
    <h2>내 기록</h2>
    <div class="stats">
      <div class="stat"><b>${games.length}</b><span>게임 (승 ${res.win} · 무 ${res.draw} · 패 ${res.loss}${res.stopped ? ` · 중단 ${res.stopped}` : ''})</span></div>
      <div class="stat"><b>${pct(oF, oT) ?? '–'}${oT ? '%' : ''}</b><span>기회 발견 비율 (${oF}/${oT})</span></div>
      <div class="stat"><b>${pct(qR, qT) ?? '–'}${qT ? '%' : ''}</b><span>퀴즈 정답률 (${qR}/${qT})</span></div>
      <div class="stat"><b>${pct(mS, mT) ?? '–'}${mT ? '%' : ''}</b><span>미션 성공 (${mS}/${mT})</span></div>
    </div>
  </div>
  <div class="card">
    <h2>자주 두는 수 TOP</h2>
    <div class="top-grid">
      <div><h3>백일 때 첫 수</h3>${topList(topCounts(wG.map((g) => g.first[0])), wG.length)}</div>
      <div><h3>흑일 때 첫 수</h3>${topList(topCounts(bG.map((g) => g.first[0])), bG.length)}</div>
      <div><h3>처음 3수 흐름</h3>${topList(topCounts(seq, 5), seq.length)}</div>
    </div>
    <p class="mut small">늘 같은 수만 두고 있다면, 새 게임의 미션이 다른 길을 권해 줄 거예요.</p>
  </div>
  <div class="card">
    <h2>최근 ${recent.length}게임 변화</h2>
    <div class="charts">
      ${barChart('기회 발견 비율', rowsOf((g) => { const o = opportunityStats(g); return { a: o.found, b: o.total }; }), '아직 메이트·기회 알림이 나온 게임이 없어요.')}
      ${barChart('퀴즈 정답률', rowsOf((g) => { const q = quizStats(g); return { a: q.right, b: q.total }; }), '아직 답한 퀴즈가 없어요. 퀴즈는 복기에서 풀 수 있어요.')}
    </div>
    <p class="mut small">막대 아래 숫자는 몇 번째 게임인지. 기회 발견 = 메이트·기회 알림 중 힌트 정답 없이 스스로 찾은 비율.</p>
  </div>
  <div class="card">
    <h2>최근 미션</h2>
    ${games.slice(-8).reverse().filter((g) => g.mission).map((g) => `<div class="quiz-row"><span class="rv-move">${fmtDate(g.date)}</span>${missionHtml(g.mission)}</div>`).join('') || '<p class="mut small">아직 미션 기록이 없어요.</p>'}
  </div>`;
}
