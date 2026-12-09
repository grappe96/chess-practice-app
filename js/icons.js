// 직접 그린 기물 실루엣과 선 아이콘 (외부 그림 없음).

// 기물 모양 (viewBox 0 0 40 40). 받침(BASE)은 모든 기물에 붙는다.
const SH = {
  p: '<circle cx="20" cy="13" r="5"/><path d="M14 31Q15 22 20 19Q25 22 26 31Z"/>',
  r: '<path d="M12 8h4v3h2.5V8h3v3H24V8h4v7H12z"/><path d="M14 15h12v16H14z"/>',
  n: '<path d="M13 31L14 22Q12 18 15 13L19 8L21 11Q28 12 28 21L27 31Z"/><circle class="e" cx="19" cy="15" r="1.4"/>',
  b: '<circle cx="20" cy="6.5" r="2.2"/><ellipse cx="20" cy="16" rx="6" ry="7.5"/><path d="M15 31Q17 24 20 23Q23 24 25 31Z"/><path class="e" d="M17.6 12.4l1.2-1.2 4 4-1.2 1.2z"/>',
  q: '<path d="M11 13L14 24H26L29 13L24 18L20 9L16 18Z"/><circle cx="11" cy="12" r="2.2"/><circle cx="20" cy="8" r="2.2"/><circle cx="29" cy="12" r="2.2"/><path d="M14 31L15 24H25L26 31Z"/>',
  k: '<path d="M19 3h2v3h3v2h-3v4h-2V8h-3V6h3z"/><path d="M13 22Q12 12 20 12Q28 12 27 22Z"/><path d="M14 31L15 22H25L26 31Z"/>',
};
const BASE = '<rect x="10" y="31" width="20" height="4" rx="1.5"/>';

// 기물 안쪽 그림 (<g>). color: 'w' | 'b', type: 'pnbrqk'
export function pieceInner(color, type) {
  return `<g class="${color === 'w' ? 'w' : 'b'}" stroke-width="1.3" stroke-linejoin="round">${SH[type]}${BASE}</g>`;
}

// 완성된 <svg> 기물
export function pieceSvg(color, type, cls = 'pc') {
  return `<svg class="${cls}" viewBox="0 0 40 40" aria-hidden="true">${pieceInner(color, type)}</svg>`;
}

// 선 아이콘 (viewBox 0 0 24 24)
export const ICON = {
  bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z"/>',
  branch: '<circle cx="6" cy="18" r="2.5"/><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7M18 10.5c0 4-6 3.5-11 6"/>',
  flag: '<path d="M5 21V4h12l-2.5 4L17 12H5"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  prev: '<path d="M18 5l-9 7 9 7M6 5v14"/>',
  next: '<path d="M6 5l9 7-9 7M18 5v14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  // 아래는 같은 선 굵기로 추가한 것
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".6"/>',
  alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  crown: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.5M4 12h.5M4 18h.5"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  restart: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  puzzle: '<path d="M5 8h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4H5z"/>',
  chart: '<path d="M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3"/>',
  board: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 12h16M12 4v16M4 8h4v4M12 12h4v4M8 16v4M16 4v4"/>',
};

export function icon(name, cls = 'ico') {
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[name] || ''}</svg>`;
}
