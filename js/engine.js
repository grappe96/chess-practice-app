// Stockfish(UCI)를 Web Worker로 돌리는 작은 래퍼.
// 한 번에 한 개의 탐색만 돌리고, 나머지 요청은 줄을 세운다.

export const ENGINE_URL = new URL('../engine/stockfish-19-lite-single.js', import.meta.url).href;

function parseInfo(line) {
  // 예: info depth 12 seldepth 18 multipv 1 score cp 34 nodes 1234 ... pv e2e4 e7e5
  if (!line.startsWith('info ') || line.includes(' bound ') || line.includes('lowerbound') || line.includes('upperbound')) return null;
  const t = line.split(' ');
  const out = { multipv: 1 };
  for (let i = 1; i < t.length; i++) {
    const k = t[i];
    if (k === 'depth') out.depth = +t[++i];
    else if (k === 'multipv') out.multipv = +t[++i];
    else if (k === 'score') { out.score = { type: t[i + 1], value: +t[i + 2] }; i += 2; }
    else if (k === 'pv') { out.pv = t.slice(i + 1); break; }
  }
  if (!out.score || !out.pv || !out.pv.length) return null;
  return out;
}

export class Engine {
  constructor(name = 'engine', url = ENGINE_URL) {
    this.name = name;
    this.url = url;
    this.worker = null;
    this.queue = [];
    this.current = null;
    this.listeners = new Set();
    this.ready = null;
    this.options = {};
  }

  onLine(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  send(cmd) { this.worker.postMessage(cmd); }

  init(options = {}) {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      let stage = 'uci';
      try {
        this.worker = new Worker(this.url);
      } catch (e) { reject(e); return; }
      const timer = setTimeout(() => reject(new Error(`${this.name}: 엔진 응답 시간 초과`)), 30000);
      this.worker.onerror = (e) => { clearTimeout(timer); reject(new Error(`${this.name}: 워커 오류 ${e.message || ''}`)); };
      this.worker.onmessage = (ev) => {
        const line = typeof ev.data === 'string' ? ev.data : String(ev.data);
        this.listeners.forEach((fn) => fn(line));
        if (stage === 'uci' && line === 'uciok') {
          stage = 'ready';
          for (const [k, v] of Object.entries(options)) this.setOption(k, v);
          this.send('isready');
        } else if (stage === 'ready' && line === 'readyok') {
          stage = 'run';
          clearTimeout(timer);
          resolve(this);
        } else if (stage === 'run') {
          this._handle(line);
        }
      };
      this.send('uci');
    });
    return this.ready;
  }

  setOption(name, value) {
    this.options[name] = value;
    this.send(`setoption name ${name} value ${value}`);
  }

  newGame() { this.send('ucinewgame'); }

  // fen: 탐색할 국면. opts: { depth, movetime, multipv, nodes }
  // 반환: { bestmove, lines: [{depth, score:{type:'cp'|'mate', value}, pv:[uci...]}], depth, cancelled }
  search(fen, opts = {}) {
    return new Promise((resolve) => {
      this.queue.push({ fen, opts, resolve, cancelled: false });
      this._next();
    });
  }

  // 대기 중인 요청은 버리고(cancelled=true 로 돌려줌) 지금 탐색은 멈춘다.
  cancelAll() {
    for (const job of this.queue) job.resolve({ bestmove: null, lines: [], depth: 0, cancelled: true });
    this.queue = [];
    if (this.current) { this.current.cancelled = true; this.send('stop'); }
  }

  // opts.tag 이 같은 요청만 취소한다 (다른 요청은 그대로 진행)
  cancelTag(tag) {
    this.queue = this.queue.filter((job) => {
      if (job.opts.tag !== tag) return true;
      job.resolve({ bestmove: null, lines: [], depth: 0, cancelled: true });
      return false;
    });
    if (this.current && this.current.opts.tag === tag && !this.current.cancelled) {
      this.current.cancelled = true;
      this.send('stop');
    }
  }

  _next() {
    if (this.current || !this.queue.length || !this.worker) return;
    const job = this.queue.shift();
    job.lines = [];
    this.current = job;
    const mpv = job.opts.multipv || 1;
    if (this.options.MultiPV !== mpv) this.setOption('MultiPV', mpv);
    // 요청마다 다른 옵션(예: Skill Level)은 탐색이 멈춰 있을 때 넣는다
    for (const [k, v] of Object.entries(job.opts.options || {})) {
      if (this.options[k] !== v) this.setOption(k, v);
    }
    this.send(`position fen ${job.fen}`);
    let go = 'go';
    if (job.opts.depth) go += ` depth ${job.opts.depth}`;
    if (job.opts.movetime) go += ` movetime ${job.opts.movetime}`;
    if (job.opts.nodes) go += ` nodes ${job.opts.nodes}`;
    if (go === 'go') go += ' depth 12';
    this.send(go);
  }

  _handle(line) {
    const job = this.current;
    if (!job) return;
    if (line.startsWith('info ')) {
      const info = parseInfo(line);
      if (info) job.lines[info.multipv - 1] = info;
      return;
    }
    if (line.startsWith('bestmove')) {
      const parts = line.split(' ');
      const bestmove = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
      const lines = job.lines.filter(Boolean);
      const depth = lines.length ? lines[0].depth : 0;
      this.current = null;
      job.resolve({ bestmove, lines, depth, cancelled: job.cancelled });
      this._next();
    }
  }

  terminate() {
    this.cancelAll();
    if (this.worker) this.worker.terminate();
    this.worker = null;
    this.ready = null;
  }
}
