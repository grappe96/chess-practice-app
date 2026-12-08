// localStorage 저장. 읽기/쓰기 실패(사생활 보호 모드, 용량 초과 등)해도 앱은 계속 돈다.

const KEY = 'chess-practice-app.v1';
const EMPTY = () => ({ settings: {}, games: [], practice: [] });
const MAX_GAMES = 200;
const MAX_PRACTICE = 100;

let cache = null;

export function load() {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    const data = raw ? JSON.parse(raw) : null;
    cache = Object.assign(EMPTY(), data && typeof data === 'object' ? data : {});
  } catch (e) {
    cache = EMPTY();
  }
  return cache;
}

export function save() {
  const data = load();
  if (data.games.length > MAX_GAMES) data.games = data.games.slice(-MAX_GAMES);
  if (data.practice.length > MAX_PRACTICE) data.practice = data.practice.slice(-MAX_PRACTICE);
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch (e) {
    return false;
  }
}

export function getSettings() { return load().settings; }
export function setSetting(k, v) { load().settings[k] = v; save(); }
