# CHANGELOG — Microphony 버전 로그

Every update to Microphony is recorded here, newest first. / Microphony의 모든 업데이트를 최신순으로 기록.

## Rules / 기록 규칙

- **Version number** `0.MINOR.PATCH` (prototype stage, `0.x`):
  - `MINOR` +1 — new world / geometry / listener / translation, new feature, new shared module, or a change to the scene
    file contract (`core/scene.js`: new field, new meaning, `SCENE_VERSION`).
  - `PATCH` +1 — bug fix, UI / text tweak, refactor, performance, docs only.
- One entry per update (one user request = one entry). Small fixes in the same request share it.
- Entry format:

```markdown
## [0.MINOR.PATCH] — YYYY-MM-DD — Short title / 짧은 제목
- **Added / 추가:** …
- **Changed / 변경:** …
- **Fixed / 수정:** …
- **Removed / 제거:** …
- **Files / 파일:** `js/...`, `styles.css`, …
- **Data / 데이터:** scene-file changes and migration (or "none")
- **Checks / 점검:** `tools/selfcheck.py` result, what was clicked through, what was not verified
- **Flexatone impact / Flexatone 영향:** touch point and log line in `docs/CROSS_PROJECT.md` (or "none")
```

Leave out the lines that do not apply. Write what is true now, including failing checks and things not verified.
해당 없는 줄은 뺀다. 실패한 점검과 확인하지 않은 것도 그대로 적는다.

---

## [0.2.1] — 2026-12-10 — Local-only notes / 로컬 전용 문서
- **Changed / 변경:** `TODO.md` and `docs/CROSS_PROJECT.md` are kept out of git (`.gitignore`) and were taken out of the
  first commit before it was pushed; both stay in the folder. README no longer links the cross-project file (says it is
  local); `CLAUDE.md` §5 says so too. / 두 문서를 git에서 제외 (폴더에는 그대로).
- **Files / 파일:** `.gitignore`, `README.md`, `CLAUDE.md`, `CHANGELOG.md`
- **Data / 데이터:** none
- **Checks / 점검:** docs only; `git ls-files` checked (neither file tracked). Self-checks not rerun (no code changed).
- **Flexatone impact / Flexatone 영향:** the contract file is no longer in this repository; Flexatone's side refers to
  it by local path only, so nothing changes there.

## [0.2.0] — 2026-12-10 — Undo / redo, autosave, unsaved-changes mark / 실행 취소, 자동 저장, 미저장 표시
- **Added / 추가:** undo / redo (↶ ↷ in the top bar, ⌘Z / ⇧⌘Z / ⌘Y): whole-scene snapshots, one step per finished change
  (0.4 s quiet, no drag), 200 steps; a removed file signal's audio stays in memory while a step refers to it.
  Autosave: scene + selection + file baseline in IndexedDB 0.8 s after a change, a synchronous localStorage copy on
  `pagehide`, the newer one restored at start; audio of file signals stored apart when the set of files changes, up to
  512 MB in all; `?new` skips the restore. Unsaved mark: `Save •` and `• Microphony` in the tab title when the scene
  differs from the last file Save / Load / New; New, Load, ⌘O and dropping a scene file ask first; `beforeunload` warns
  only when autosave failed or the audio was over the cap. ⌘S saves.
  / 실행 취소·다시 실행, 자동 저장과 복원, 파일 미저장 표시와 확인, ⌘S·⌘O.
- **Changed / 변경:** removing a signal no longer drops its audio at once (pruned once no undo step needs it). The HRIR
  model store moved from `ui/app.js` into `ui/store.js` (same database `microphony`, store `kv`, key `hrir`).
- **Files / 파일:** `js/core/history.js` (new), `js/ui/store.js` (new), `js/ui/autosave.js` (new), `js/ui/app.js`,
  `js/core/i18n.js`, `styles.css`, `js/selfcheck/checks.js`, `README.md`, `docs/BROWSER_SUPPORT.md`,
  `.claude/launch.json` (second config `microphony-alt`, port 8138, for when 8137 is taken)
- **Data / 데이터:** scene file unchanged. New browser storage keys: IndexedDB `kv` → `autosave`, `autosave.files`;
  localStorage `microphony.autosave.unload`.
- **Checks / 점검:** `python3 tools/selfcheck.py` 68 / 68 passed (2 new: history order / limit / rebase; `normalizeScene`
  is stable through JSON). In headless Chrome (scratch page loading the app in an iframe): undo buttons off at start;
  two edits → `Save •`, `• Microphony`; ⌘Z, ⌘Z, ⇧⌘Z gave yaw 30 → 0 → 30; a WAV dropped, removed, ⌘Z brought back the
  signal and its audio; after a reload the scene (yaw 30) and the audio came back with "Restored the last session";
  `?new` started from yaw 0.
- **Not verified / 미검증:** the confirm dialogs (native `confirm`), ⌘S download, the `beforeunload` warning, the 512 MB
  cap and storage refusals (private mode, quota), a reload during a drag; the Claude Browser pane refused to open the
  page, so nothing was clicked by hand.
- **Flexatone impact / Flexatone 영향:** none (no touch point).

## [0.1.0] — 2026-12-10 — Repository setup before git / git 연결 전 저장소 구성
- **Added / 추가:** `CLAUDE.md` (agent rules: no build, dependency direction, scene-file contract, bilingual text, checks,
  change log, git, sister project Flexatone); `CHANGELOG.md` (this file); `.gitignore`; `.github/workflows/selfcheck.yml`
  (self-checks in headless Chrome on every push / PR); `docs/CROSS_PROJECT.md` (touch points T1–T8 seen from Microphony,
  decisions, impact log); `docs/BROWSER_SUPPORT.md`. README links to them.
  / 에이전트 규칙, 변경 기록, gitignore, CI, 교차 프로젝트 계약, 브라우저 지원 문서 추가.
- **Baseline / 기준선:** everything described in `README.md` as of this date (Phase 1 plus all eight Thurston geometries,
  (κ, τ) plane, generator lists, polygon walls, sound-speed field, viewport, listener's view, probe light, timeline,
  measured HRIR sets) is version 0.1.0. Earlier work was not logged entry by entry.
  / 이 날짜의 README에 적힌 모든 기능을 0.1.0으로 본다. 그 이전 작업은 항목별로 기록하지 않았다.
- **Files / 파일:** `CLAUDE.md`, `CHANGELOG.md`, `.gitignore`, `.github/workflows/selfcheck.yml`, `docs/CROSS_PROJECT.md`,
  `docs/BROWSER_SUPPORT.md`, `README.md`
- **Data / 데이터:** none (scene format `microphony.scene` version 1 unchanged)
- **Checks / 점검:** `python3 tools/selfcheck.py` 66 / 66 passed (no code changed). The CI workflow was not run — there is
  no git repository or remote yet. / CI는 아직 저장소가 없어 실행하지 않음.
- **Flexatone impact / Flexatone 영향:** answers Flexatone's open log line of 2026-12-09 ("add its own cross-project file
  and rules"); two lines in `docs/CROSS_PROJECT.md` §3. Flexatone files were read, not changed.
