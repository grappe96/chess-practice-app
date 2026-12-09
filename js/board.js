// 체스판 화면: 평면 SVG 기물, 클릭/드래그로 수 두기, 하이라이트, 화살표, 칸 이름 툴팁.
import { pieceSvg, pieceInner } from './icons.js';

const FILES = 'abcdefgh';
const PIECE_NAME = { k: '킹', q: '퀸', r: '룩', b: '비숍', n: '나이트', p: '폰' };
const NS = 'http://www.w3.org/2000/svg';

export function pieceName(type) { return PIECE_NAME[type]; }

export class BoardView {
  // opts.getMoves(square) -> chess.js verbose moves from that square (둘 수 없으면 [])
  // opts.onMove({from, to, promotion})
  constructor(root, opts) {
    this.root = root;
    this.opts = opts;
    this.orientation = 'w';
    this.selected = null;
    this.targets = [];
    this.lastMove = null;
    this.marks = {};      // square -> className (힌트 등)
    this.arrows = [];     // {from, to, color?, rank?(1~3), dash?, opacity?}
    this.checkSquare = null;
    this.position = null; // chess.board() 결과
    this.build();
  }

  build() {
    this.root.classList.add('board-wrap');
    this.root.innerHTML = '';
    this.ranksEl = document.createElement('div');
    this.ranksEl.className = 'coords ranks';
    this.filesEl = document.createElement('div');
    this.filesEl.className = 'coords files';
    this.area = document.createElement('div');
    this.area.className = 'board-area';
    this.grid = document.createElement('div');
    this.grid.className = 'board';
    this.squares = {};
    for (let i = 0; i < 64; i++) {
      const el = document.createElement('div');
      el.className = 'sq';
      this.grid.appendChild(el);
    }
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('viewBox', '0 0 8 8');
    this.svg.classList.add('arrows');
    this.promo = document.createElement('div');
    this.promo.className = 'promo hidden';
    this.tip = document.createElement('div');
    this.tip.className = 'sq-tip hidden';
    this.tip.setAttribute('aria-hidden', 'true');
    // 결과 카드 등 판을 덮는 것을 넣는 자리
    this.overlay = document.createElement('div');
    this.overlay.className = 'board-overlay hidden';
    this.area.append(this.grid, this.svg, this.promo, this.tip, this.overlay);
    const corner = document.createElement('div');
    corner.className = 'coords corner';
    this.root.append(this.ranksEl, this.area, corner, this.filesEl);
    this.layout();
    this.grid.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.grid.addEventListener('pointermove', (e) => this.onHover(e));
    this.grid.addEventListener('pointerleave', () => this.tip.classList.add('hidden'));
  }

  // 방향에 따라 칸 이름과 가장자리 좌표를 다시 붙인다
  layout() {
    const cells = this.grid.children;
    for (let i = 0; i < 64; i++) {
      const r = Math.floor(i / 8), c = i % 8;
      const file = this.orientation === 'w' ? c : 7 - c;
      const rank = this.orientation === 'w' ? 8 - r : r + 1;
      const sq = FILES[file] + rank;
      const el = cells[i];
      el.dataset.sq = sq;
      // a1(file 0, rank 1)이 어두운 칸
      el.classList.toggle('dark', (file + rank) % 2 === 1);
      el.classList.toggle('light', (file + rank) % 2 === 0);
      el.innerHTML = '';
      this.squares[sq] = el;
    }
    const files = this.orientation === 'w' ? FILES.split('') : FILES.split('').reverse();
    const ranks = this.orientation === 'w' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
    this.filesEl.innerHTML = files.map((f) => `<span>${f}</span>`).join('');
    this.ranksEl.innerHTML = ranks.map((r) => `<span>${r}</span>`).join('');
  }

  setOrientation(color) {
    if (color === this.orientation) return;
    this.orientation = color;
    this.layout();
    this.render();
  }

  setPosition(board) { this.position = board; this.render(); }

  pieceAt(sq) {
    if (!this.position) return null;
    const file = FILES.indexOf(sq[0]);
    const rank = +sq[1];
    return this.position[8 - rank][file];
  }

  render() {
    for (const [sq, el] of Object.entries(this.squares)) {
      const pc = this.pieceAt(sq);
      const key = pc ? pc.color + pc.type : '';
      if (el.dataset.pc !== key) {
        el.dataset.pc = key;
        el.innerHTML = pc ? pieceSvg(pc.color, pc.type) : '';
      }
      el.classList.toggle('last', !!this.lastMove && (this.lastMove.from === sq || this.lastMove.to === sq));
      el.classList.toggle('selected', this.selected === sq);
      el.classList.toggle('check', this.checkSquare === sq);
      const t = this.targets.find((m) => m.to === sq);
      el.classList.toggle('target', !!t && !t.captured);
      el.classList.toggle('capture', !!t && !!t.captured);
      el.classList.remove('mark-king', 'mark-from', 'mark-to', 'mark-intent', 'mark-ok');
      if (this.marks[sq]) el.classList.add(...this.marks[sq].split(' '));
    }
    this.drawArrows();
  }

  setLastMove(m) { this.lastMove = m ? { from: m.from, to: m.to } : null; }
  setCheck(sq) {
    if (sq && sq !== this.checkSquare) {
      // 체크가 새로 걸릴 때만 번쩍이는 효과를 다시 튼다
      const el = this.squares[sq];
      if (el) { el.classList.remove('check-flash'); void el.offsetWidth; el.classList.add('check-flash'); }
    }
    if (!sq) Object.values(this.squares).forEach((el) => el.classList.remove('check-flash'));
    this.checkSquare = sq;
  }
  setMarks(marks) { this.marks = marks || {}; this.render(); }
  setArrows(arrows) { this.arrows = arrows || []; this.drawArrows(); }
  clearSelection() { this.selected = null; this.targets = []; this.hidePromo(); this.render(); }

  // 판을 덮는 내용 (null 이면 걷어 낸다)
  setOverlay(node) {
    this.overlay.innerHTML = '';
    if (node) this.overlay.appendChild(node);
    this.overlay.classList.toggle('hidden', !node);
  }

  center(sq) {
    const file = FILES.indexOf(sq[0]);
    const rank = +sq[1];
    const x = this.orientation === 'w' ? file : 7 - file;
    const y = this.orientation === 'w' ? 8 - rank : rank - 1;
    return [x + 0.5, y + 0.5];
  }

  // 화살표: 몸통 + 삼각 머리, rank 가 있으면 끝에 번호 배지
  drawArrows() {
    let s = '';
    for (const a of this.arrows) {
      if (!a.from || !a.to || a.from === a.to) continue;
      const [x1, y1] = this.center(a.from);
      const [x, y] = this.center(a.to);
      const d = Math.hypot(x - x1, y - y1);
      const ux = (x - x1) / d, uy = (y - y1) / d;
      const ex = x - ux * 0.34, ey = y - uy * 0.34;
      const px = -uy * 0.22, py = ux * 0.22;
      const col = a.color || 'var(--acc)';
      const op = a.opacity ?? (a.dash ? 0.85 : 1);
      s += `<g style="opacity:${op}"><line x1="${x1 + ux * 0.2}" y1="${y1 + uy * 0.2}" x2="${ex}" y2="${ey}" style="stroke:${col}" stroke-width="0.15" stroke-linecap="round"${a.dash ? ' stroke-dasharray=".22 .16"' : ''}/>`
        + `<polygon points="${x - ux * 0.06},${y - uy * 0.06} ${ex + px},${ey + py} ${ex - px},${ey - py}" style="fill:${col}"/></g>`;
      if (a.rank) {
        const bx = x + 0.28, by = y - 0.28;
        s += `<g class="arrow-badge"><circle cx="${bx}" cy="${by}" r="0.19" style="fill:${col};opacity:${op < 0.5 ? 0.75 : 1}"/>`
          + `<text x="${bx}" y="${by + 0.075}" font-size="0.22" text-anchor="middle" font-weight="700" style="fill:var(--on-acc)">${a.rank}</text></g>`;
      }
    }
    this.svg.innerHTML = s;
  }

  squareFromPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    const sqEl = el && el.closest ? el.closest('.sq') : null;
    return sqEl && this.grid.contains(sqEl) ? sqEl.dataset.sq : null;
  }

  // 마우스를 올린 칸의 이름을 작게 띄운다 (터치에서는 띄우지 않음)
  onHover(e) {
    if (e.pointerType !== 'mouse' || this.dragging) { this.tip.classList.add('hidden'); return; }
    const sq = this.squareFromPoint(e.clientX, e.clientY);
    if (!sq) { this.tip.classList.add('hidden'); return; }
    if (this.tip.textContent !== sq) this.tip.textContent = sq;
    const box = this.area.getBoundingClientRect();
    const cell = this.squares[sq].getBoundingClientRect();
    this.tip.style.left = `${cell.left - box.left + cell.width / 2}px`;
    this.tip.style.top = `${cell.top - box.top}px`;
    this.tip.classList.remove('hidden');
  }

  select(sq) {
    const moves = this.opts.getMoves(sq);
    if (!moves.length) { this.clearSelection(); return false; }
    this.selected = sq;
    this.targets = moves;
    this.hidePromo();
    this.render();
    return true;
  }

  tryMove(to) {
    const cands = this.targets.filter((m) => m.to === to);
    if (!cands.length) return false;
    const from = this.selected;
    if (cands.some((m) => m.promotion)) {
      this.showPromo(from, to, cands[0].color);
      return true;
    }
    this.selected = null; this.targets = [];
    this.opts.onMove({ from, to });
    return true;
  }

  onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    const sq = this.squareFromPoint(e.clientX, e.clientY);
    if (!sq) return;
    // 이미 고른 기물이 있으면 목적지로 시도
    if (this.selected && sq !== this.selected && this.tryMove(sq)) return;
    if (this.selected === sq) { this.startDrag(e, sq, true); return; }
    if (this.select(sq)) this.startDrag(e, sq, false);
  }

  startDrag(e, sq, wasSelected) {
    e.preventDefault();
    const pc = this.pieceAt(sq);
    if (!pc) return;
    const size = this.grid.getBoundingClientRect().width / 8;
    const ghost = document.createElementNS(NS, 'svg');
    ghost.setAttribute('viewBox', '0 0 40 40');
    ghost.setAttribute('class', 'pc drag');
    ghost.innerHTML = pieceInner(pc.color, pc.type);
    ghost.style.width = ghost.style.height = `${size}px`;
    let moved = false;
    const startX = e.clientX, startY = e.clientY;
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
      if (!moved) { moved = true; this.dragging = true; this.root.appendChild(ghost); this.squares[sq].classList.add('dragging'); this.tip.classList.add('hidden'); }
      ghost.style.left = `${ev.clientX - size / 2}px`;
      ghost.style.top = `${ev.clientY - size / 2}px`;
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      this.dragging = false;
      this.squares[sq].classList.remove('dragging');
      ghost.remove();
      if (!moved) { if (wasSelected) this.clearSelection(); return; }
      const to = this.squareFromPoint(ev.clientX, ev.clientY);
      if (to && to !== sq && this.tryMove(to)) return;
      this.render();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  showPromo(from, to, color) {
    this.promo.innerHTML = '';
    const label = document.createElement('div');
    label.className = 'promo-label';
    label.textContent = '어떤 기물로 바꿀까요?';
    this.promo.appendChild(label);
    for (const t of ['q', 'r', 'b', 'n']) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'promo-btn';
      b.innerHTML = pieceSvg(color, t);
      b.title = PIECE_NAME[t];
      b.setAttribute('aria-label', PIECE_NAME[t]);
      b.addEventListener('click', () => {
        this.hidePromo();
        this.selected = null; this.targets = [];
        this.opts.onMove({ from, to, promotion: t });
      });
      this.promo.appendChild(b);
    }
    this.promo.classList.remove('hidden');
  }

  hidePromo() { this.promo.classList.add('hidden'); }
}
