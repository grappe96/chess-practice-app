// 체스판 화면: 유니코드 기물, 클릭/드래그로 수 두기, 하이라이트, 화살표.

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const VS15 = '︎'; // 이모지 대신 글자 모양으로 그리게 한다
const FILES = 'abcdefgh';
const PIECE_NAME = { k: '킹', q: '퀸', r: '룩', b: '비숍', n: '나이트', p: '폰' };

export function pieceGlyph(type) { return GLYPH[type] + VS15; }
export function pieceName(type) { return PIECE_NAME[type]; }

export class BoardView {
  // opts.getMoves(square) -> chess.js verbose moves from that square (내 차례가 아니면 [])
  // opts.onMove({from, to, promotion})
  constructor(root, opts) {
    this.root = root;
    this.opts = opts;
    this.orientation = 'w';
    this.selected = null;
    this.targets = [];
    this.lastMove = null;
    this.marks = {};      // square -> className (힌트 등)
    this.arrows = [];     // {from, to, color}
    this.checkSquare = null;
    this.position = null; // chess.board() 결과
    this.build();
  }

  build() {
    this.root.classList.add('board-wrap');
    this.root.innerHTML = '';
    this.grid = document.createElement('div');
    this.grid.className = 'board';
    this.squares = {};
    for (let i = 0; i < 64; i++) {
      const el = document.createElement('div');
      el.className = 'sq';
      this.grid.appendChild(el);
    }
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('viewBox', '0 0 8 8');
    this.svg.classList.add('arrows');
    this.promo = document.createElement('div');
    this.promo.className = 'promo hidden';
    this.root.append(this.grid, this.svg, this.promo);
    this.layout();
    this.grid.addEventListener('pointerdown', (e) => this.onPointerDown(e));
  }

  // 방향에 따라 칸 이름을 다시 붙인다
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
      if (r === 7) { const f = document.createElement('span'); f.className = 'coord file'; f.textContent = FILES[file]; el.appendChild(f); }
      if (c === 0) { const k = document.createElement('span'); k.className = 'coord rank'; k.textContent = rank; el.appendChild(k); }
      const p = document.createElement('span');
      p.className = 'piece';
      el.appendChild(p);
      this.squares[sq] = el;
    }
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
      const span = el.querySelector('.piece');
      span.textContent = pc ? pieceGlyph(pc.type) : '';
      span.className = 'piece' + (pc ? (pc.color === 'w' ? ' white' : ' black') : '');
      el.classList.toggle('last', !!this.lastMove && (this.lastMove.from === sq || this.lastMove.to === sq));
      el.classList.toggle('selected', this.selected === sq);
      el.classList.toggle('check', this.checkSquare === sq);
      const t = this.targets.find((m) => m.to === sq);
      el.classList.toggle('target', !!t && !t.captured);
      el.classList.toggle('capture', !!t && !!t.captured);
      el.classList.remove('mark-king', 'mark-from', 'mark-to', 'mark-intent');
      if (this.marks[sq]) el.classList.add(...this.marks[sq].split(' '));
    }
    this.drawArrows();
  }

  setLastMove(m) { this.lastMove = m ? { from: m.from, to: m.to } : null; }
  setCheck(sq) { this.checkSquare = sq; }
  setMarks(marks) { this.marks = marks || {}; this.render(); }
  setArrows(arrows) { this.arrows = arrows || []; this.drawArrows(); }
  clearSelection() { this.selected = null; this.targets = []; this.hidePromo(); this.render(); }

  center(sq) {
    const file = FILES.indexOf(sq[0]);
    const rank = +sq[1];
    const x = this.orientation === 'w' ? file : 7 - file;
    const y = this.orientation === 'w' ? 8 - rank : rank - 1;
    return [x + 0.5, y + 0.5];
  }

  drawArrows() {
    const NS = 'http://www.w3.org/2000/svg';
    this.svg.innerHTML = '';
    const defs = document.createElementNS(NS, 'defs');
    this.svg.appendChild(defs);
    this.arrows.forEach((a, i) => {
      const color = a.color || 'var(--arrow)';
      const id = `ah${i}`;
      const marker = document.createElementNS(NS, 'marker');
      marker.setAttribute('id', id);
      marker.setAttribute('viewBox', '0 0 10 10');
      marker.setAttribute('refX', '5'); marker.setAttribute('refY', '5');
      marker.setAttribute('markerWidth', '3'); marker.setAttribute('markerHeight', '3');
      marker.setAttribute('orient', 'auto-start-reverse');
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', 'M0,0 L10,5 L0,10 z');
      path.setAttribute('fill', color);
      marker.appendChild(path);
      defs.appendChild(marker);
      const [x1, y1] = this.center(a.from);
      let [x2, y2] = this.center(a.to);
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
      x2 -= (dx / len) * 0.3; y2 -= (dy / len) * 0.3;
      const line = document.createElementNS(NS, 'line');
      line.setAttribute('x1', x1); line.setAttribute('y1', y1);
      line.setAttribute('x2', x2); line.setAttribute('y2', y2);
      line.setAttribute('stroke', color);
      line.setAttribute('stroke-width', '0.17');
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('opacity', '0.85');
      line.setAttribute('marker-end', `url(#${id})`);
      this.svg.appendChild(line);
    });
  }

  squareFromPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    const sqEl = el && el.closest ? el.closest('.sq') : null;
    return sqEl && this.grid.contains(sqEl) ? sqEl.dataset.sq : null;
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
    const ghost = document.createElement('span');
    ghost.className = `piece drag ${pc.color === 'w' ? 'white' : 'black'}`;
    ghost.textContent = pieceGlyph(pc.type);
    const size = this.grid.getBoundingClientRect().width / 8;
    ghost.style.fontSize = getComputedStyle(this.squares[sq].querySelector('.piece')).fontSize;
    ghost.style.width = ghost.style.height = `${size}px`;
    let moved = false;
    const startX = e.clientX, startY = e.clientY;
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
      if (!moved) { moved = true; document.body.appendChild(ghost); this.squares[sq].classList.add('dragging'); }
      ghost.style.left = `${ev.clientX - size / 2}px`;
      ghost.style.top = `${ev.clientY - size / 2}px`;
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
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
    label.textContent = '어떤 기물로 바꿀까?';
    this.promo.appendChild(label);
    for (const t of ['q', 'r', 'b', 'n']) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `piece ${color === 'w' ? 'white' : 'black'}`;
      b.textContent = pieceGlyph(t);
      b.title = PIECE_NAME[t];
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
