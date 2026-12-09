// 라이트/다크 화면 모드. 기본은 시스템 설정을 따르고, 버튼으로 바꾼 값은 저장한다.
import * as store from './storage.js';
import { icon } from './icons.js';

const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const systemTheme = () => (mq && mq.matches ? 'dark' : 'light');

export function currentTheme() {
  const t = document.documentElement.dataset.theme;
  return t === 'light' || t === 'dark' ? t : systemTheme();
}

function apply(choice) {
  if (choice === 'light' || choice === 'dark') document.documentElement.dataset.theme = choice;
  else delete document.documentElement.dataset.theme;
}

function paint(btn) {
  const dark = currentTheme() === 'dark';
  btn.innerHTML = icon(dark ? 'sun' : 'moon');
  btn.title = dark ? '라이트 모드로' : '다크 모드로';
  btn.setAttribute('aria-label', btn.title);
}

export function setupTheme(btn) {
  apply(store.getSettings().theme);
  paint(btn);
  btn.addEventListener('click', () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    // 고른 값이 시스템 설정과 같으면 '시스템 따름'으로 되돌린다
    const choice = next === systemTheme() ? 'system' : next;
    store.setSetting('theme', choice);
    apply(choice);
    paint(btn);
  });
  if (mq && mq.addEventListener) mq.addEventListener('change', () => paint(btn));
}
