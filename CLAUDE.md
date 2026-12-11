# Microphony — agent rules / 에이전트 규칙

Read this before changing anything in this folder. What the app is, how to run it and its conventions are in `README.md`.
이 폴더에서 무엇을 바꾸기 전에 읽는다. 앱 설명·실행 방법·규약은 `README.md`.

## 1. Hard rules / 필수 규칙

1. **No build step.** Plain browser ES modules served as static files (`python3 tools/serve.py`). No Node, npm, bundler,
   CommonJS or CDN. Relative imports always carry the `.js` extension. Tools in `tools/` use the Python standard library only.
   빌드 없음. 정적 ES 모듈, `.js` 확장자 명시, 도구는 파이썬 표준 라이브러리만.
2. **Dependency direction** (downward only, no cycles):
   `main.js` → `ui/*` → `engine/*` → `audio/*`, `dsp/*` → `core/*`. `selfcheck/*` may import anything.
   `core`, `dsp`, `audio`, `engine` never touch the DOM (`document`, `window`) — they run in the Worker
   (`engine/worker.js`). The one exception is `core/i18n.js` (`localStorage`, `document.documentElement.lang`), which the
   Worker does not import. 의존은 아래로만. 하위 계층은 DOM 금지 (Worker에서 돌기 때문). 예외: `core/i18n.js`.
3. **The engine boundary:** every world × listener reduces to a path list (delay, one gain per basis kernel, arrival
   direction). A new world, geometry or listener produces that list; it does not add its own playback path.
   모든 세계 × 청자는 경로 목록으로 환원. 새 기능은 그 목록을 만들 뿐, 자체 재생 경로를 만들지 않는다.
4. **The scene file is a contract.** `core/scene.js`: `format: 'microphony.scene'`, `version`. A new field gets a default
   and a clamp in `normalizeScene`, so older files load unchanged. A change that old files cannot express the same way
   raises `SCENE_VERSION` and adds a migration. 장면 파일은 계약: 새 필드는 기본값과 범위를 `normalizeScene`에,
   의미가 바뀌면 버전을 올리고 이전 파일 변환을 넣는다.
5. **Bilingual parity:** every user-facing string is a key in `core/i18n.js` with both English and Korean.
   UI 문구는 모두 `core/i18n.js`에 영어·한국어 둘 다.
6. **Honest physics:** a real-world constant that was scaled is written into `world.exaggerations`; a model that is not
   exact says so in its file header (what it gets right, what it does not).
   과장한 현실 상수는 `world.exaggerations`에 기록하고, 근사 모델은 파일 머리말에 한계를 적는다.
7. **Every control can be enveloped; every slider resets.** A number field is made with `num()` in `ui/app.js`, never a
   bare `<input type=number>`: when it shows a number of the scene, `num()` finds its path (`detectPath`,
   `core/envelope.js`) and adds the envelope box by itself — so read the value from `state.scene` inside the getter,
   and do not show a derived number (dB of a factor, …) in a field meant to be enveloped. A slider is made with
   `slider()` (double-click = back to its default from `defaultScene()`), and sits in the same `row()` as its number
   field so an open envelope also stills it. A new scene number must work when an envelope writes it at any time:
   its clamp lives in `normalizeScene`, and a value that only the source or the signal may vary over time is handled
   in `engine/render.js` like the source gain and position (exactly), everything else falls to the
   world-at-emission-time blocks. Leave the box out only with `envelope: false` and a reason in a comment (a browser
   preference, not the scene; signal parameters — shaping a sound over time is Flexatone's). A new check proves a
   constant envelope on the new number changes nothing.
   모든 조절기는 엔벨로프가 가능하고 모든 슬라이더는 더블클릭으로 기본값. 숫자 칸은 `num()`(장면의 수면 엔벨로프 상자가
   자동으로 붙음; getter 안에서 `state.scene`을 읽을 것), 슬라이더는 `slider()`(더블클릭 = `defaultScene()`의 기본값)로
   만들고 같은 `row()`에 둔다. 새 장면 값은 엔벨로프가 언제든 써 넣어도 되도록 범위를 `normalizeScene`에 둔다.
   빼려면 `envelope: false`와 이유 주석. 일정한 엔벨로프가 아무것도 바꾸지 않음을 점검으로 보인다.

## 2. Checks / 점검

1. `python3 tools/selfcheck.py` (headless Chrome, exit 0 = all passed; `--filter <text>`, `-v`). In the page: `/?selfcheck`.
2. New maths gets a check with a known answer in `js/selfcheck/checks.js` (a closed form, a mode sum, a symmetry).
3. For a UI change, open the app (`.claude/launch.json` → `microphony`, port 8137), use the change, and read the console
   for errors.
4. Report what was checked and what was **not**. 확인한 것과 확인하지 않은 것을 모두 보고한다.

## 3. Change log — `CHANGELOG.md` (mandatory) / 변경 기록 (필수)

Every update ends with a new entry at the top of `CHANGELOG.md` (format and numbering rules are in that file).
An update is not finished until it is logged. Log failing checks and unverified parts as they are.
Other sessions may edit this folder at the same time: re-read the top of the file right before writing and take the
next free number. 모든 업데이트는 `CHANGELOG.md` 맨 위에 항목을 남겨야 끝난다. 실패·미확인도 그대로.

## 4. Git / 깃

**No commit and no push unless the user says so.** Each time: "commit" covers a commit only, "push" (or "commit and push")
covers that one push; an earlier instruction does not carry over to later work, and a finished update implies neither.
**사용자가 지시하기 전에는 커밋도 푸시도 하지 않는다.** 지시는 그때 한 번에만 해당하며, 업데이트가 끝났다고 커밋·푸시하지 않는다.

Order: change → checks (§2) → `CHANGELOG.md` entry (§3) → report, leaving the changes uncommitted. Commit / push only
when told. The site https://changjinha.github.io/microphony/ is served from `main` (GitHub Pages), so a push publishes.
순서: 변경 → 점검 → 로그 → 보고 (커밋하지 않은 채로). 커밋·푸시는 지시가 있을 때만. `main`에 푸시하면 GitHub Pages 사이트에 바로 반영된다.

When told to commit:
- Stage only your own files (`git add <files> CHANGELOG.md`), never `git add .` / `-A`; check `git status --short` first.
- Commit message: `v0.MINOR.PATCH: <one-line summary>` with the number just logged.
- Never `--force`, `--no-verify`, history rewrites, or committing secrets / `.claude/settings.local.json`.
- If a requested push fails, do not force: try `git pull --rebase` once, otherwise stop and report the exact error.
- Say in the report whether a commit / push happened, and list what is left uncommitted.

## 5. Sister project: Flexatone / 자매 프로젝트 Flexatone

**Flexatone** (`~/Documents/Flexatone`) makes sound sources (curves, glissandi, its studios). **Microphony places and
hears them.** The two are linked through files only — a bundle from Flexatone in, rendered audio back — never by
importing each other's code. Copying a small piece with a note of where it came from is allowed (`audio/wav.js` does).
Flexatone = 음원, Microphony = 배치·청취. 파일로만 연결하고 서로의 코드를 import 하지 않는다.

- **Contract:** `docs/CROSS_PROJECT.md` — a local file, kept out of git like `TODO.md` (`.gitignore`) (touch points T1–T8, decisions, impact log Microphony → Flexatone).
  Flexatone's own: `~/Documents/Flexatone/docs/CROSS_PROJECT.md`; its rules: `flexatone_architecture_agent_guide.md` §9.
1. **Never edit files in `~/Documents/Flexatone`.** Reading them to judge an impact is allowed.
   Flexatone 폴더의 파일은 절대 수정하지 않는다. 읽기만 허용.
2. **Impact check:** before finishing an update, ask whether it touches a touch point in `docs/CROSS_PROJECT.md`
   (scene file, WAV in / out, axes and units, time base, translation to ears, the bundle, shared terms). If it does,
   add a line to the impact log there and put a short "Flexatone impact / Flexatone 영향" paragraph in the report.
   끝내기 전 접점에 닿는지 확인 → 닿으면 영향 로그 한 줄 + 보고에 "Flexatone 영향" 단락.
3. **Incoming impacts:** when starting work on a touch point, read the impact log of Flexatone's `docs/CROSS_PROJECT.md`
   for open lines addressed to Microphony and tell the user. When one is handled, record it as done in this project's
   log (Flexatone's file is updated by a Flexatone session, not from here).
   접점 작업을 시작할 때 Flexatone 로그의 Microphony 대상 open 항목을 읽어 알리고, 처리하면 이쪽 로그에 done으로 기록.
4. **Triggering work there:** if Flexatone needs follow-up work, propose it with a short self-contained brief (what changed
   here, what should change there, how to check it). Start a session in `~/Documents/Flexatone` **only after the user
   says yes**, and never while the user says they are working there.
   Flexatone 후속 작업은 짧은 브리프로 제안하고, 사용자 승인 후에만 그 폴더에서 세션을 시작한다.
5. **Scope:** sound-source synthesis and composition (curves, glissandi, studios, tempo, sampler) belong to Flexatone;
   do not rebuild them here. 음원 합성·작곡 기능은 Flexatone 몫, 여기서 다시 만들지 않는다.
