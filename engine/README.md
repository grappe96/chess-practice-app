# engine/

브라우저에서 Web Worker로 돌리는 Stockfish 엔진 파일입니다.

| 파일 | 설명 |
|---|---|
| `stockfish-19-lite-single.js` | Stockfish.js 19 (라이트, 싱글스레드) 로더 |
| `stockfish-19-lite-single.wasm` | 엔진 본체(WebAssembly). `.js`와 같은 폴더에 있어야 합니다 |
| `Copying.txt` | GNU GPL v3 전문 (Stockfish / Stockfish.js 라이선스) |

- 출처: npm 패키지 [`stockfish@19.0.1`](https://www.npmjs.com/package/stockfish)의 `bin/` 폴더에서 수정 없이 가져왔습니다.
- 원본 저장소
  - Stockfish: https://github.com/official-stockfish/Stockfish
  - Stockfish.js: https://github.com/nmrugg/stockfish.js
- 라이선스: GPL-3.0 (`Copying.txt` 참고). 소스 코드는 위 원본 저장소에서 받을 수 있습니다.

싱글스레드 버전은 `SharedArrayBuffer`(cross-origin isolation 헤더)가 필요 없어서 GitHub Pages 같은 정적 호스팅에서 그대로 동작합니다.
