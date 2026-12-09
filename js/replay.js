// 영상 판독식 복기: 처음부터 한 수씩 자동 재생하고, 놓친 순간과 퀴즈에서 멈춘다.
import { Chess } from '../vendor/chess.js/chess.js';
import { BoardView } from './board.js';
import { icon } from './icons.js';
import { INTENTS, intentLabel } from './intent.js';
import { replayLine, buildStops, STOP_KINDS } from './stops.js';
import { scoreToCp, describeMove, describeUci, CHANCE_KEEP } from './coach.js';
import { missionHtml } from './records.js';
import { ensurePuzzle, stopMark } from './review.js';
import * as store from './storage.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
export const SPEEDS = [
  { id: 'slow', label: '느리게', ms: 1600 },
  { id: 'normal', label: '보통', ms: 1000 },
  { id: 'fast', label: '빠르게', ms: 500 },
];
const MAX_TRIES = 2;            // 이만큼 틀리면 정답 공개
const CHECK_SEARCH = { depth: 12, movetime: 1200, tag: 'review' };
const RESUME_AFTER_RIGHT = 1400; // 맞힌 뒤 다시 재생까지
const fullMoves = (ply) => Math.ceil(ply / 2);

export class Replay {
  // deps: { engine, onNewGame(), onList(), onSaved() }
  constructor(root, deps) {
    this.root = root;
    this.deps = deps;
    this.board = null;
    this.R = null;
  }

  get active() { return !!this.R; }

  open(game) {
    this.close();
    const line = replayLine(game);
    const stops = buildStops(game, line).map((s) => ({ ...s, state: 'pending', tries: 0 }));
    let speed = SPEEDS.findIndex((s) => s.id === store.getSettings().replaySpeed);
    if (speed < 0) speed = 1;
    this.R = { game, ...line, stops, at: 0, playing: false, timer: null, stop: null, phase: null, speed, quizzes: [], done: false };
    this.build();
    this.render();
    this.enterStopIfAny();
    if (!this.R.stop) this.play();
  }

  close() {
    if (!this.R) return;
    clearTimeout(this.R.timer);
    clearTimeout(this.R.resume);
    this.deps.engine.cancelTag('review');
    this.R = null;
  }

  // ---------- 화면 뼈대 ----------
  build() {
    const g = this.R.game;
    this.root.innerHTML = `
    <div class="replay">
      <div class="board-col">
        <div class="player-bar"><span class="who">${g.userColor === 'w' ? '흑' : '백'} · 엔진</span><span class="tag" id="rp-think"></span></div>
        <div id="rp-board"></div>
        <div class="player-bar"><span class="who">${g.userColor === 'w' ? '백' : '흑'} · 나</span></div>
      </div>
      <aside class="panel" aria-label="복기 패널">
        <div class="panel-head">
          <div class="row"><div class="status">복기</div><span class="mut small" id="rp-count"></span></div>
          <div class="mut small" id="rp-sub"></div>
        </div>
        <div class="tl-wrap">
          <div class="tl" id="rp-tl" role="slider" tabindex="0" aria-label="재생 위치" aria-valuemin="0"></div>
          <div class="tl-legend">${Object.entries(STOP_KINDS).map(([k, v]) => `<span><i class="mk ${k}"></i>${v.label}</span>`).join('')}</div>
        </div>
        <div class="tab-body rp-body" id="rp-body" aria-live="polite"></div>
        <div class="acts">
          <button type="button" id="rp-prev" aria-label="이전 수">${icon('prev')}<span>이전</span></button>
          <button type="button" id="rp-play" class="pri"></button>
          <button type="button" id="rp-next"></button>
        </div>
        <div class="newgame rp-foot">
          <label><span>재생 속도</span><select id="rp-speed">${SPEEDS.map((s, i) => `<option value="${i}">${s.label}</option>`).join('')}</select></label>
          <button type="button" id="rp-list" class="ghost">${icon('list')}복기 목록</button>
        </div>
      </aside>
    </div>`;
    this.board = new BoardView(this.root.querySelector('#rp-board'), {
      getMoves: (sq) => this.getMoves(sq),
      onMove: (m) => this.tryMove(m),
    });
    this.board.setOrientation(g.userColor);
    const $ = (s) => this.root.querySelector(s);
    $('#rp-prev').addEventListener('click', () => this.step(-1));
    $('#rp-next').addEventListener('click', () => (this.R.stop && this.R.stop.state === 'pending' ? this.skipStop() : this.step(1)));
    $('#rp-play').addEventListener('click', () => (this.R.playing ? this.pause() : this.play()));
    $('#rp-speed').value = this.R.speed;
    $('#rp-speed').addEventListener('change', (e) => {
      this.R.speed = +e.target.value;
      store.setSetting('replaySpeed', SPEEDS[this.R.speed].id);
      if (this.R.playing) { clearTimeout(this.R.timer); this.schedule(); }
    });
    $('#rp-list').addEventListener('click', () => { this.close(); this.deps.onList(); });
    const tl = $('#rp-tl');
    tl.addEventListener('click', (e) => {
      const mk = e.target.closest('.mk');
      if (mk) { this.seek(+mk.dataset.at); return; }
      const box = tl.getBoundingClientRect();
      this.seek(Math.round(((e.clientX - box.left) / box.width) * this.R.moves.length));
    });
    tl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); this.step(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); this.step(1); }
    });
  }

  // ---------- 재생 ----------
  schedule() {
    const R = this.R;
    clearTimeout(R.timer);
    R.timer = setTimeout(() => {
      if (!this.R || !R.playing) return;
      if (R.at >= R.moves.length) { this.finish(); return; }
      this.goto(R.at + 1);
      if (this.R && R.playing && !R.stop) this.schedule();
    }, SPEEDS[R.speed].ms);
  }

  play() {
    const R = this.R;
    if (!R) return;
    if (R.stop && R.stop.state === 'pending') return; // 멈춘 문제는 풀거나 건너뛰어야 진행
    this.leaveStop();
    // 같은 국면에 멈춤이 하나 더 있으면 그것부터
    this.enterStopIfAny();
    if (R.stop) { this.render(); return; }
    if (R.at >= R.moves.length) { R.at = 0; R.done = false; this.enterStopIfAny(); if (R.stop) { this.render(); return; } }
    R.playing = true;
    this.render();
    this.schedule();
  }

  pause() {
    const R = this.R;
    R.playing = false;
    clearTimeout(R.timer);
    this.render();
  }

  step(d) {
    const R = this.R;
    this.pause();
    this.leaveStop();
    this.goto(Math.max(0, Math.min(R.moves.length, R.at + d)));
    if (d > 0 && R.at >= R.moves.length && !R.stop) this.finish();
  }

  seek(at) {
    this.pause();
    this.leaveStop();
    this.goto(Math.max(0, Math.min(this.R.moves.length, at)));
  }

  goto(at) {
    const R = this.R;
    R.at = at;
    R.done = false;
    this.enterStopIfAny();
    this.render();
  }

  enterStopIfAny() {
    const R = this.R;
    const s = R.stops.find((x) => x.at === R.at && x.state === 'pending');
    if (!s) return;
    R.playing = false;
    clearTimeout(R.timer);
    R.stop = s;
    R.phase = s.kind === 'quiz' ? 'ask' : 'try';
    R.msg = null;
    R.tried = null;
  }

  leaveStop() {
    const R = this.R;
    clearTimeout(R.resume);
    if (R.stop) this.deps.engine.cancelTag('review');
    R.stop = null; R.phase = null; R.msg = null; R.tried = null; R.checking = false;
  }

  skipStop() {
    const s = this.R.stop;
    if (s && s.state === 'pending') {
      s.state = 'skipped';
      if (s.kind === 'quiz') this.recordQuiz(s, null);
      this.save();
    }
    this.leaveStop();
    this.render();
    this.play();
  }

  // ---------- 직접 두기 ----------
  getMoves(sq) {
    const R = this.R;
    if (!R || !R.stop || R.stop.kind === 'quiz' || R.phase !== 'try' || R.checking) return [];
    const c = new Chess(R.fens[R.at]);
    if (c.turn() !== R.game.userColor) return [];
    return c.moves({ square: sq, verbose: true });
  }

  async tryMove(m) {
    const R = this.R;
    const s = R.stop;
    if (!s || R.phase !== 'try' || R.checking) return;
    const fen = R.fens[R.at];
    const c = new Chess(fen);
    let mv;
    try { mv = c.move({ from: m.from, to: m.to, promotion: m.promotion || 'q' }); } catch (e) { return; }
    R.tried = { from: mv.from, to: mv.to, fen: c.fen() };
    const uci = mv.from + mv.to + (mv.promotion || '');
    let ok;
    if (s.best && (uci === s.best || uci === s.best.slice(0, 4) && !s.best[4])) ok = true;
    else if (mv.from === s.played.from && mv.to === s.played.to) ok = false;
    else if (c.isCheckmate()) ok = true;
    else {
      R.checking = true;
      R.msg = { kind: 'info', text: '확인하는 중…' };
      this.render();
      const at = R.at;
      const res = await this.deps.engine.search(c.fen(), CHECK_SEARCH);
      if (this.R !== R || R.stop !== s || R.at !== at || res.cancelled) return;
      R.checking = false;
      const l = res.lines[0];
      if (!l) ok = false;
      else if (s.kind === 'mate') ok = l.score.type === 'mate' && l.score.value < 0 && -l.score.value <= (s.n || 3) - 1;
      else ok = -scoreToCp(l.score) >= (s.e1 ?? 0) - CHANCE_KEEP;
    }
    if (ok) {
      s.state = 'solved';
      R.phase = 'done';
      R.msg = { kind: 'ok', text: `잘했어요! ${describeMove(mv)}${s.kind === 'mate' ? ', 메이트로 가는 길이에요.' : ', 좋은 수예요.'}` };
      this.save();
      this.render();
      R.resume = setTimeout(() => { if (this.R === R && R.stop === s) this.play(); }, RESUME_AFTER_RIGHT);
      return;
    }
    s.tries++;
    if (s.tries >= MAX_TRIES) {
      s.state = 'failed';
      R.phase = 'done';
      R.tried = null;
      R.msg = { kind: 'answer', text: this.reason(s) };
      if (s.kind === 'mate') ensurePuzzle(R.game, s, R.fens[s.at]);
      this.save();
      this.render();
      return;
    }
    R.msg = { kind: 'bad', text: '아쉬워요, 한 번 더 해 보세요.' };
    this.render();
    // 잠깐 보여 준 뒤 판을 되돌린다
    setTimeout(() => { if (this.R === R && R.stop === s && R.phase === 'try') { R.tried = null; this.render(); } }, 700);
  }

  // 2번 틀렸을 때 보여 줄 정답과 짧은 이유
  reason(s) {
    const R = this.R;
    const fen = R.fens[s.at];
    const best = s.best ? describeUci(fen, s.best) : '';
    if (s.kind === 'mate') return `정답: ${best}. 이 수부터 ${s.n}수 안에 메이트로 이어져요. 이 국면은 메이트 연습장에 넣어 둘게요.`;
    if (s.kind === 'chance') {
      const gain = s.e0 != null && s.e1 != null ? Math.round((s.e1 - s.e0) / 100) : null;
      return `정답: ${best}. 이 수로 기물을 얻을 수 있었어요${gain >= 3 ? ` (약 +${gain}점)` : ''}.`;
    }
    const after = R.fens[s.at + 1];
    const ref = s.refute && after ? describeUci(after, s.refute) : '';
    const lost = Math.round((s.loss || 0) / 100);
    return `실제로 둔 수 뒤에는 상대가 약 ${lost}점을 가져갈 수 있었어요${ref ? ` (상대의 좋은 수: ${ref})` : ''}. 더 안전한 수: ${best}.`;
  }

  // ---------- 퀴즈 ----------
  answer(id) {
    const R = this.R;
    const s = R.stop;
    if (!s || s.kind !== 'quiz' || R.phase !== 'ask') return;
    const right = s.cls.ids.includes(id);
    s.state = right ? 'solved' : 'failed';
    s.choice = id;
    R.phase = 'done';
    this.recordQuiz(s, id);
    this.save();
    this.render();
  }

  recordQuiz(s, choice) {
    const R = this.R;
    R.quizzes = R.quizzes.filter((q) => q.at !== s.at);
    R.quizzes.push({
      at: s.at, moveNo: Math.floor((s.at - 1) / 2) + 1, san: s.move.san, main: s.cls.main, ids: s.cls.ids,
      choice, correct: !!choice && s.cls.ids.includes(choice), skipped: !choice,
    });
  }

  // 게임 기록에 복기 결과와 퀴즈 결과를 남긴다
  save() {
    const R = this.R;
    const data = store.load();
    const g = data.games.find((x) => x.id === R.game.id);
    if (!g) return;
    g.quizzes = R.quizzes.slice().sort((a, b) => a.at - b.at);
    g.review = { stops: R.stops.map((s) => ({ kind: s.kind, at: s.at, state: s.state })), date: Date.now() };
    store.save();
    this.deps.onSaved?.();
  }

  finish() {
    const R = this.R;
    R.playing = false;
    clearTimeout(R.timer);
    R.done = true;
    this.render();
  }

  // ---------- 그리기 ----------
  render() {
    const R = this.R;
    if (!R) return;
    const $ = (s) => this.root.querySelector(s);
    const N = R.moves.length;
    const s = R.stop;
    // 판
    let fen = R.fens[R.at];
    let last = R.moves[R.at - 1] || null;
    if (R.tried) { fen = R.tried.fen; last = R.tried; }
    const c = new Chess(fen);
    this.board.setLastMove(last);
    this.board.setCheck(c.inCheck() ? c.findPiece({ type: 'k', color: c.turn() })[0] : null);
    this.board.clearSelection();
    const arrows = [];
    const marks = {};
    if (s && s.kind !== 'quiz') {
      if (!R.tried) arrows.push({ from: s.played.from, to: s.played.to, dash: true, color: 'var(--coord)' });
      if (s.state === 'failed' && s.best) { arrows.push({ from: s.best.slice(0, 2), to: s.best.slice(2, 4), color: 'var(--ok)' }); marks[s.best.slice(2, 4)] = 'mark-ok'; }
    }
    if (s && s.kind === 'quiz' && R.phase === 'done') {
      s.cls.arrows.forEach((a) => arrows.push({ ...a, color: 'var(--quiz)' }));
      marks[s.move.to] = 'mark-intent';
    }
    this.board.setPosition(c.board());
    this.board.setMarks(marks);
    this.board.setArrows(arrows);

    // 머리
    const done = R.stops.filter((x) => x.state !== 'pending').length;
    $('#rp-count').textContent = `${fullMoves(R.at)} / ${fullMoves(N)}수 · 멈춤 ${done}/${R.stops.length}`;
    const d = new Date(R.game.date);
    $('#rp-sub').textContent = `${d.getMonth() + 1}/${d.getDate()} 게임 · ${R.game.resultText || ''}`;
    $('#rp-think').textContent = R.checking ? '확인 중' : '';

    // 타임라인
    const tl = $('#rp-tl');
    tl.setAttribute('aria-valuemax', N);
    tl.setAttribute('aria-valuenow', R.at);
    tl.setAttribute('aria-valuetext', `${fullMoves(R.at)}수`);
    const pos = (at) => (N ? (at / N) * 100 : 0);
    tl.innerHTML = `<div class="fill" style="width:${pos(R.at)}%"></div><div class="knob" style="left:${pos(R.at)}%"></div>`
      + R.stops.map((x) => `<button type="button" class="mk ${x.kind} ${x.state}" data-at="${x.at}" style="left:${pos(x.at)}%" aria-label="${fullMoves(x.at) || 1}수 ${STOP_KINDS[x.kind].label}${x.state === 'pending' ? '' : ' (끝남)'}" title="${fullMoves(x.at) || 1}수 · ${STOP_KINDS[x.kind].label}"></button>`).join('');

    // 버튼
    const play = $('#rp-play');
    const blocked = s && s.state === 'pending';
    play.disabled = !!blocked;
    play.innerHTML = R.playing ? `${icon('pause')}<span>멈춤</span>` : `${icon('play')}<span>${R.done || R.at >= N ? '처음부터' : '재생'}</span>`;
    play.setAttribute('aria-label', R.playing ? '멈춤' : '재생');
    $('#rp-prev').disabled = R.at === 0 || R.checking;
    const next = $('#rp-next');
    next.innerHTML = blocked ? `${icon('next')}<span>건너뛰기</span>` : `${icon('next')}<span>다음</span>`;
    next.disabled = (!blocked && R.at >= N) || R.checking;

    // 본문
    $('#rp-body').innerHTML = this.bodyHtml();
    $('#rp-body').querySelectorAll('[data-intent]').forEach((b) => b.addEventListener('click', () => this.answer(b.dataset.intent)));
    $('#rp-body').querySelector('#rp-continue')?.addEventListener('click', () => { this.leaveStop(); this.play(); });
    $('#rp-body').querySelector('#rp-again')?.addEventListener('click', () => this.restart());
    $('#rp-body').querySelector('#rp-new')?.addEventListener('click', () => { this.close(); this.deps.onNewGame(); });
    $('#rp-body').querySelector('#rp-practice')?.addEventListener('click', () => { this.close(); this.deps.onList(true); });
  }

  restart() {
    const R = this.R;
    R.stops.forEach((x) => { if (x.state === 'skipped') { x.state = 'pending'; x.tries = 0; } });
    this.leaveStop();
    R.at = 0;
    R.done = false;
    this.enterStopIfAny();
    if (!R.stop) this.play(); else this.render();
  }

  bodyHtml() {
    const R = this.R;
    const s = R.stop;
    if (R.done && !s) return this.summaryHtml();
    if (!s) {
      const nextStop = R.stops.find((x) => x.state === 'pending' && x.at >= R.at);
      const lastMove = R.moves[R.at - 1];
      const who = lastMove ? (lastMove.color === R.game.userColor ? '내 수' : '상대 수') : '';
      return `<p class="idle">${R.playing ? '재생 중이에요.' : '멈춰 있어요.'} ${lastMove ? `${who}: <b>${esc(describeMove(lastMove))}</b>` : '처음 국면이에요.'}</p>
        <p class="mut small">${nextStop ? `다음 멈춤: ${fullMoves(nextStop.at) || 1}수 · ${STOP_KINDS[nextStop.kind].label}` : R.stops.length ? '남은 멈춤이 없어요.' : '이 판은 멈출 곳이 없었어요. 끝까지 보고 정리를 확인하세요.'}</p>`;
    }
    const kindHead = {
      mate: `${s.n}수 안에 메이트가 있었어요`,
      chance: '노릴 기회가 있었어요',
      blunder: `여기서 약 ${Math.round((s.loss || 0) / 100)}점을 잃었어요`,
    };
    if (s.kind === 'quiz') {
      const opts = INTENTS.map((it) => {
        let cls = '';
        if (R.phase === 'done') {
          if (it.id === s.cls.main) cls = 'right';
          else if (it.id === s.choice) cls = s.cls.ids.includes(it.id) ? 'right' : 'wrong';
        }
        return `<button type="button" class="opt ${cls}" data-intent="${it.id}" ${R.phase === 'done' ? 'disabled' : ''}><b>${it.label}</b><span>${it.desc}</span></button>`;
      }).join('');
      let fb = '';
      if (R.phase === 'done') {
        const right = s.state === 'solved';
        fb = `<p class="fb ${right ? 'ok' : 'bad'}">${right ? '정답이에요!' : `아쉬워요. 정답은 <b>${intentLabel(s.cls.main)}</b>.`} ${esc(s.cls.text)}${right ? '' : ' (보라색 화살표)'}</p>
          <button type="button" class="primary" id="rp-continue">${icon('play', 'ico sm')}계속 재생</button>`;
      }
      return `<div class="stop-head">${stopMark('quiz')}<div><span class="ttl">상대가 왜 이 수를 뒀을까요?</span><span class="sub">상대 수: ${esc(describeMove(s.move))}</span></div></div>
        <div class="opts">${opts}</div>${fb}`;
    }
    let body = `<div class="stop-head">${stopMark(s.kind)}<div><span class="ttl">${kindHead[s.kind]}</span><span class="sub">점선은 실제로 둔 수(${esc(describeMove(s.played))})예요.</span></div></div>`;
    if (R.phase === 'try') {
      body += '<p class="ask">더 좋은 수가 있었어요. 직접 두어 보세요.</p>';
      if (R.msg) body += `<p class="fb ${R.msg.kind}">${esc(R.msg.text)}</p>`;
      body += `<div class="tries"><span class="mut small">남은 기회</span>${[0, 1].map((i) => `<i class="${i < MAX_TRIES - s.tries ? '' : 'x'}"></i>`).join('')}</div>`;
    } else {
      body += `<p class="fb ${R.msg?.kind || ''}">${esc(R.msg?.text || '')}</p>`;
      if (s.state === 'failed') body += `<button type="button" class="primary" id="rp-continue">${icon('play', 'ico sm')}계속 재생</button>`;
    }
    return body;
  }

  summaryHtml() {
    const R = this.R;
    const user = R.stops.filter((s) => s.kind !== 'quiz');
    const solved = user.filter((s) => s.state === 'solved').length;
    const qs = R.stops.filter((s) => s.kind === 'quiz');
    const qRight = qs.filter((s) => s.state === 'solved').length;
    const failedMate = user.filter((s) => s.kind === 'mate' && s.state !== 'solved').length;
    const row = (s) => {
      const st = { solved: ['맞힘', 'ok'], failed: ['못 풂', 'bad'], skipped: ['건너뜀', ''], pending: ['안 봄', ''] }[s.state];
      return `<div class="li">${stopMark(s.kind)}<span class="when">${fullMoves(s.at) || 1}수</span><span>${STOP_KINDS[s.kind].label}</span><em class="pill ${st[1]}">${st[0]}</em></div>`;
    };
    return `<div class="stop-head">${icon('check')}<div><span class="ttl">복기 끝</span><span class="sub">${R.game.resultText ? esc(R.game.resultText) : ''}</span></div></div>
      <div class="stat3">
        <div><b>${user.length ? `${solved}/${user.length}` : '–'}</b>맞힌 수</div>
        <div><b>${qs.length ? `${qRight}/${qs.length}` : '–'}</b>퀴즈</div>
        <div><b>${R.game.mission ? { success: '성공', fail: '실패', active: '–' }[R.game.mission.status] : '–'}</b>미션</div>
      </div>
      ${R.stops.map(row).join('')}
      ${R.game.mission ? `<div class="sum-mission">${missionHtml(R.game.mission)}</div>` : ''}
      ${failedMate ? `<p class="mut small">못 푼 메이트 ${failedMate}개는 메이트 연습장에 있어요.</p>` : ''}
      <div class="btn-row">
        <button type="button" id="rp-new" class="primary">${icon('plus', 'ico sm')}새 게임</button>
        ${failedMate ? `<button type="button" id="rp-practice">${icon('puzzle', 'ico sm')}연습장</button>` : ''}
        <button type="button" id="rp-again">${icon('restart', 'ico sm')}처음부터</button>
      </div>`;
  }
}

