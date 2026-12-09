# chess-practice-app

체스 엔진과 두면서 실전 감각을 연습하는 개인용 웹 앱입니다. 특히 **2~3수 남은 체크메이트를 알아채는 연습**에 초점을 맞췄습니다.

- 바로 열기: https://grappe96.github.io/chess-practice-app/
- 엔진 점검 페이지: https://grappe96.github.io/chess-practice-app/tools/engine-check.html

듀오링고로 체스를 배우다가, 배운 걸 실제 대국에서 써 보고 싶어서 만들었습니다.

## 무엇을 하나

- 브라우저 안에서 엔진(Stockfish)과 바로 대국합니다. 서버·로그인 없이 동작하고 기록은 브라우저(localStorage)에만 저장됩니다.
- 내 차례에 3수 이내 메이트가 있으면 알려 주고, 단계별 힌트를 줍니다.
- 메이트가 아니어도 기물 하나 이상을 얻을 기회가 있으면 알려 줍니다.
- 상대가 2~3수 메이트를 노리면 경고합니다.
- 게임이 끝나면 결과 카드가 판을 덮고, [복기 시작]을 누르면 영상 판독식 복기가 시작됩니다. 처음부터 한 수씩 자동 재생하다가 놓친 메이트·큰 실수·놓친 기회에서 멈춰 직접 다시 두어 보고(2번 틀리면 정답과 이유), 상대 수에서는 의도 퀴즈를 냅니다. 한 판 최대 6번 멈춥니다.
- 놓친 메이트는 "메이트 연습장"에서 다시 풀 수 있습니다.
- 자주 두는 첫 수를 모아 보여 주고, 다른 길로 가 보는 미션을 줍니다.

## 화면

1. **대국** — 체스판 + 패널(코치 | 후보 수 | 이번 판 탭), 하단 [힌트 | 후보 수 | 기권], 오늘의 미션, 엔진 난이도(8단계, 기본 "중하"). 라이트/다크 모드(시스템 설정 따름, 오른쪽 위 버튼으로 전환)
2. **복기·연습장** — 끝난 게임 목록에서 영상 판독식 복기 시작, 메이트 연습장(놓친 메이트 국면 퍼즐)
3. **내 기록** — 자주 두는 첫 수 TOP, 기회 발견 비율, 퀴즈 정답률 변화, 미션 성공률

## 구성

빌드 도구 없는 정적 HTML/CSS/JS입니다. GitHub Pages "Deploy from a branch"(`main`, `/`)로 그대로 배포됩니다.

```
index.html          앱 화면
css/                스타일
js/                 앱 코드 (ES 모듈)
engine/             Stockfish.js 라이트 싱글스레드 엔진 (.js + .wasm) 과 라이선스
vendor/chess.js/    chess.js (체스 규칙) 와 라이선스
tools/              엔진 점검 페이지
```

로컬에서 볼 때는 아무 정적 서버로 저장소 루트를 열면 됩니다(`.wasm`은 `application/wasm`으로 서빙돼야 함). 파일을 더블클릭(`file://`)으로 열면 Web Worker가 막혀 엔진이 동작하지 않습니다.

## 사용한 라이브러리와 라이선스

| 이름 | 용도 | 라이선스 | 출처 |
|---|---|---|---|
| Stockfish 19 | 체스 엔진 | GPL-3.0 | https://github.com/official-stockfish/Stockfish |
| Stockfish.js 19.0.1 (lite, single-threaded) | Stockfish의 WebAssembly 빌드 | GPL-3.0 | https://github.com/nmrugg/stockfish.js (`engine/Copying.txt`) |
| chess.js 1.4.0 | 수 생성·규칙 판정 | BSD-2-Clause, Copyright (c) 2025 Jeff Hlywa | https://github.com/jhlywa/chess.js (`vendor/chess.js/LICENSE`) |
| IBM Plex Sans KR | 화면 글꼴 (Google Fonts에서 불러옴, 없으면 시스템 글꼴) | SIL Open Font License 1.1 | https://github.com/IBM/plex |

기물(평면 실루엣)과 선 아이콘은 이 저장소에서 직접 그린 SVG입니다. 외부 기물 이미지는 쓰지 않습니다.

## 라이선스

GPL-3.0을 따르는 Stockfish를 함께 배포하므로 이 저장소 전체를 **GNU General Public License v3.0**으로 배포합니다. 전문은 [`LICENSE`](LICENSE)에 있습니다. chess.js는 BSD-2-Clause 조건에 따라 원래 저작권 표시를 유지합니다.
