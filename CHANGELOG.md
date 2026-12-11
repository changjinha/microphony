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

## [0.24.3] — 2026-12-11 — Islands 11 work kept out of the repository / Islands 11 작업물을 저장소에서 제외
- **Changed / 변경:** `.gitignore` now keeps the Islands 11 work local: `example/islands11*`, `tools/islands11.py`,
  `docs/Islands11*` (as well as `renders/`, which already held its WAV and MP4 renders). The files stay on disk; the
  repository holds the app only. The entries v0.23.0–v0.24.2 below still describe that work as it was made.
  Islands 11 작업물(장면·생성 스크립트·설명문, 렌더한 소리·영상)은 로컬에만 두고 저장소에는 앱만 넣는다. 파일은 디스크에 그대로.
- **Changed / 변경:** `README.md` — the `tools/islands11.py` line removed from the layout; `example/` marked local only.
- **Files / 파일:** `.gitignore`, `README.md`, `CHANGELOG.md`
- **Data / 데이터:** none
- **Checks / 점검:** `git status --ignored` shows the Islands 11 files as ignored and none staged. `tools/selfcheck.py`
  not run (no code changed).
- **Flexatone impact / Flexatone 영향:** none (file layout of this repository only; the scene files still exist locally).

## [0.24.2] — 2026-12-10 — Islands 11: the tour 9 guide on its own and merged with the Swarm guide; tour 9 video with captions / Islands 11: 투어 9 설명문 (단독·Swarm 안내서와 합본), 자막 달린 투어 9 영상
- **Added / 추가:** `docs/Islands11_Space_Tour_9.docx` (+ `.pdf`, 10 pages): tour 9 only — program notes, how the space
  is classified and controlled, the timeline of every control, a station table written as time ranges (each sub-event
  with its own range), render, video and limits; four figures (maps, timeline, video stills).
  투어 9만 다루는 설명문. 정거장 표는 시각 구간으로.
- **Added / 추가:** `docs/Islands11_Swarm_and_Space.docx` (+ `.pdf`, 39 pages): a copy of the composer's Flexatone
  guide (*Islands 11 – Swarm*) with tour 9 woven in for a portfolio — title, an opening paragraph on the two stages,
  a Microphony subsection under "How the pieces were made", five rows in the history table, two rows in "Who decided
  what", section 6 (the piece in Space) beside section 5 (Swarm), and Part 3 · Space anatomy. Original sections and
  figures 1–19 unchanged; the composer's own file untouched.
  Flexatone 안내서에 투어 9를 자리마다 넣은 합본.
- **Removed / 제거:** the tours 8 + 9 guide of 0.24.1 (`docs/Islands11_Space_Tours_8_9.*`), on the composer's word
  that tour 9 should stand alone; moved out of the repository folder, not deleted.
- **Added / 추가:** `renders/video/islands11_9_tour_room_first_full.mp4` (git-ignored): 465 s, 960 × 540, 30 fps,
  with the tour 9 audio. No probe light, no arrival paths, no motion trails; two caption lines over the view note in
  the lower left (the space now; the numbers changing), generated from the event list of `tools/islands11.py`; the
  picture follows every world number at each frame (lattice bends with κ, τ), not only the switches.
- **Added / 추가:** `js/ui/viewport.js` — view option `trail` (default on; not in the UI, not saved): off hides the
  dotted whole-path of moving sources. 움직이는 음원의 전체 경로 표시 끄기 (보기 옵션, 기본 켜짐).
- **Fixed / 수정:** `js/ui/viewport.js` — the κ, τ label of the (κ, τ) plane shows 3 significant figures instead of
  every digit of an enveloped value.
- **Files / 파일:** `js/ui/viewport.js`, `docs/Islands11_Space_Tour_9.docx`, `docs/Islands11_Space_Tour_9.pdf`,
  `docs/Islands11_Swarm_and_Space.docx`, `docs/Islands11_Swarm_and_Space.pdf`, `CHANGELOG.md`
- **Data / 데이터:** none
- **Checks / 점검:** `tools/selfcheck.py` 111/111. Both documents opened and exported in Microsoft Word; every page
  viewed. Video: all 13 950 frames written, encoded length 465.0 s; 16 frames spread over the piece viewed (listener
  and both sources in frame, captions correct for their times). Not verified: the remaining frames one by one; the
  `trail` option was not clicked through in the app (it has no control); the video was not watched with sound.
- **Flexatone impact / Flexatone 영향:** none (no touch point changed; Flexatone's files only read).

## [0.24.1] — 2026-12-10 — Islands 11: a guide to tours 8 and 9, and video of the tours / Islands 11: 투어 8·9 설명문과 투어 영상
- **Added / 추가:** `docs/Islands11_Space_Tours_8_9.docx` (and its `.pdf`), English, in the styles of the composer's
  *Islands 11 – Swarm* guide so the two can be merged: Part 1 program notes (what Microphony is, how the tours came
  about, who decided what, the two forms), Part 2 how the space is controlled (dimension, boundaries, the three
  families of curved geometry as planes of numbers, the fourth axis, switch-only-when-flat, a table of every control,
  timelines of every control and station tables for both tours), Part 3 the render (common frame, passthrough, ride,
  video, what is exact). Four figures: maps of the families, the two timelines (drawn from the scene files), four
  stills of tour 9.
  투어 8·9 설명문 (영문, 원래 안내서 양식): 공간 분류·제어 변수·타임라인 변화.
- **Added / 추가:** videos rendered outside the app (headless Chrome with a virtual clock, scratch tooling, not in the
  repository): the first 30 s of tours 7, 8, 9 (960 × 540, 15 fps) and tour 8 in full (960 × 540, 20 fps), lattice on,
  probe light at the speed of sound with 5 m half distance, a look-ahead camera that keeps listener and pair in view
  and zooms out before the teleports. Files in `renders/video/` (git-ignored).
- **Files / 파일:** `docs/Islands11_Space_Tours_8_9.docx`, `docs/Islands11_Space_Tours_8_9.pdf`, `CHANGELOG.md`
- **Data / 데이터:** none
- **Checks / 점검:** the document opened and exported to PDF in Microsoft Word; all 14 pages viewed. Every time and
  value in the station tables was taken from the event lists and scene files; the timeline figures are drawn from the
  scene files directly. Video frames checked at 0:15, 0:20, 0:22, 0:28, 0:40, 3:30 of tour 8. Not verified: the rest of
  the video frames; whether the tours sound as the text describes has not been judged by listening; the composer's listening notes on
  tours 8 and 9 are left out on purpose. Selfcheck not run (no code changed).
- **Flexatone impact / Flexatone 영향:** none (documentation; no touch point changed).

## [0.24.0] — 2026-12-10 — Playing the timeline; Islands 11 mixes and tours, tour renders / 타임라인 재생; Islands 11 조합·투어와 투어 렌더
- **Added / 추가:** a bar over the timeline (`js/ui/transport.js`): ▶ Play / ❚❚ Pause (Shift + Space), ⏮ Start, the
  time. The playhead runs in real time to the end of the scene and the viewport, panels and switch tracks follow it —
  nothing is rendered. With a full render of the scene as it is now, that sound plays along and drives the playhead;
  after an edit the bar says the render is out of date and plays the picture only. Dragging the timeline while it
  plays jumps and goes on playing. A preview that takes the speakers stops it. A scene is now written as conditions
  on the timeline, watched by playing it, and heard by dropping in the audio and rendering.
  타임라인 위 재생 막대: 장면을 실제 속도로 재생 (렌더 없음), 지금 장면의 전체 렌더가 있으면 그 소리와 함께.
- **Added / 추가:** `tools/islands11.py` writes three mixes of the three journeys,
  `example/islands11_4_mix_ascent`, `…_5_mix_descent`, `…_6_mix_two_waves` (`.microphony.json`): 39 – 40 events in the
  journey (53.5 – 426.8 s), moves of 2 – 8 s, holds averaging 4.6 / 4.6 / 5.2 s (shortest 1.4 – 1.8 s at a climax,
  longest 9 – 11 s in a trough). Each has a form heard through closeness, spin, density and how far the world is from
  flat 3-D: 4 one rise to a five-dimensional peak at about 0.62 of the journey, then a collapse to far stillness and the
  room; 5 an anti-climax that starts at its densest (5-D, fast) and loosens to a far line, almost still; 6 a false
  climax in the torus and Klein bottle, a trough in the room where only the listener walks, a long second rise to the
  antipode of S³ at about 0.84, a short open coda. The pair's x, y, z are a sampled trajectory (100 per second); the
  build refuses a switch where the world is not flat or the dimension not whole, and holds that would average outside
  4 – 7 s. The opening, teleports and return are those of the journeys. No trial versions, no gain ride yet.
  세 여정을 형식(상승·하강·두 물결)에 따라 잘게 이어 붙인 조합 세 개.
- **Added / 추가:** after listening to 1 – 3 (2 the most interesting; the boundaries of 1 good, its morphs of
  dimension too long; 3 heard only at changes of dimension), three tours on the spine of 2:
  `example/islands11_7_tour_boundaries_first`, `…_8_tour_geometries_first`, `…_9_tour_room_first`. In flat 3-D the
  3-torus, Klein bottle and room (listener walks to a corner) take turns with the (κ, τ) plane (S²×R, Nil, S³,
  SL₂R~, H²×R) and the stretch family (H³, Sol); the dimension runs on without a hold (3 → 2 → 1 → 2 → 3 → 4, or
  1 → 4, 4 → 5 → 2 → 3, 4 → 2 → 1 → 3); at four dimensions the fourth axis never rests for about 75 s: Nil×E, S³×E,
  E²×H² → H²×H², H⁴ → Sol₀⁴, then on to another dimension. Holds of 4 s per weight (1.6 – 4.8 s), moves scaled to fill
  the journey (×0.72 – 0.75). `Mix` takes `h=0` (no hold) and `hold_unit`.
  2를 뼈대로 경계·쉬지 않는 차원 모핑·4차원의 넷째 축을 이은 투어 세 개.
- **Files / 파일:** `js/ui/transport.js` (new), `js/ui/app.js`, `js/core/i18n.js`, `styles.css`, `tools/islands11.py`,
  `example/islands11_{4,5,6,7,8,9}_*.microphony.json` (new), `README.md`
- **Data / 데이터:** none (the render remembers the scene it was made of; not in the scene file)
- **Checks / 점검:** in the app (fresh origin): preset 2 without audio — Play runs the playhead 2.53 s in 2.5 s, the
  geometry select changes from the (κ, τ) plane to the stretch family when the playhead runs from 279 s across the switch before 283 s,
  Shift + Space starts and stops; default scene rendered — the bar says "with the sound of the render" and the
  playhead follows it; an edit turns it to "picture only — the scene changed". Mix 6 loads (18 envelopes kept by
  normalizeScene) and plays at 6:00 with no console error. The mixes and tours: no pass closer than 1.1 m to the listener in the
  journey; the world every 15 s matches the plan (tours 7 – 9 read through sceneAt). `tools/selfcheck.py`: 111/111. Test renders (whole scene, the
  app's render path in Workers): mixes 4 / 5 / 6 peak +6.5 / +16.2 / +13.3 dBFS without a ride (not finished: they
  need a ride and a final render); tours 7 / 8 / 9 +7.2 / +7.6 / +5.5 dBFS; tour 8 left the Klein-bottle cell at
  161 – 162 s (orbit 6.5 m) — the boundary orbits are now at most 5 m, no sample outside in any tour. All renders:
  0 – 22.4 s and 455.8 – 465 s equal the file sample for sample, no non-finite sample.
- **Renders / 렌더:** `renders/islands11_7_tour_boundaries_first.wav`, `…_8_tour_geometries_first.wav`,
  `…_9_tour_room_first.wav` (32-bit float stereo 48 kHz, 465.010 s), with the gain ride
  (`example/islands11_ride.json`: down to −8.5 / −9.0 / −6.5 dB; tours 8 and 9 measured twice). Peaks −1.0 / −0.7 /
  −1.0 dBFS. Not listened to here; whether the forms are heard as meant is not verified.
- **Flexatone impact / Flexatone 영향:** none (new scene files of the existing format; the UI change does not touch a
  touch point) / 없음

## [0.23.1] — 2026-12-10 — Islands 11: final renders, with a gain ride where they went over / Islands 11: 최종 렌더와 넘는 구간의 게인 라이드
- **Added / 추가:** `tools/islands11.py --ride <render.wav> …` measures a render made from the current scene files and
  adds to `example/islands11_ride.json` the gain curve that keeps it under −1 dBFS: per 0.1 s the dB it is over, taken
  at emission times from 1 s before to 0.2 s after (sound needs time to arrive), falling at most 20 dB/s, rising at most
  10 dB/s, 0.5 dB steps; written into the full-length scenes as `sources.@srcL.gainDb` and `sources.@srcR.gainDb`.
  Never before 22.5 s or after 455 s (the file as it is). The trials do not have it. Without a ride file the script
  writes the same bytes as before (checked).
  렌더를 재서 −1 dBFS를 넘는 만큼 두 음원의 세기를 곡선으로 낮추는 라이드. 처음과 끝의 원곡 구간은 건드리지 않음.
- **Renders / 렌더:** `renders/islands11_1_dimension_boundary.wav`, `…_2_eight_geometries.wav`,
  `…_3_fourth_axis.wav`: 32-bit float stereo, 48 kHz, 465.010 s, through the app's own full-render path (chunks of
  emission time in module Workers, each with its slice of the file, overlap-added; here 3 s chunks, headless Chrome,
  driven by a script outside the repository), not through the output stage, not normalised. First renders peaked at
  +14.9 (1, the one-dimensional stretch 1:45 – 2:09), +4.3 (2), +1.2 dBFS (3); rides down to −16, −5.5, −2.5 dB;
  after one ride: −1.0, −0.04, −1.0 dBFS. In 2 three 0.1 s windows stay over −1 dBFS (172.6 s, 177.0 – 177.1 s,
  up to −0.04 dBFS); a second ride was not run. Render time on 16 cores: about 23 min each when two ran side by side.
  These WAVs (179 MB each) are not in `.gitignore`; they are not meant to be committed.
- **Files / 파일:** `tools/islands11.py`, `example/islands11_ride.json` (new), `example/islands11_*.microphony.json`
  (full-length ones carry the ride), `renders/*.wav` (new, untracked)
- **Data / 데이터:** none (gain envelopes in the existing format).
- **Checks / 점검:** each final render: 0 – 22.4 s and 455.8 – 465 s equal `islands_11_space.wav` sample for sample
  (0 difference), no non-finite sample, peaks as above. `python3 tools/selfcheck.py` 111/111 passed (no engine code
  changed). **Not verified:** listening by ear; how the ride sounds (it lowers the whole stretch, the world's own
  build-up included); the notes `solvReach` (presets 2 and 3: some geodesics of the stretch family beyond the reach
  of the search at those times) were not looked into.
- **Flexatone impact / Flexatone 영향:** none beyond 0.23.0 (T8: the renders could go back to Flexatone as samples;
  nothing there changes).

## [0.23.0] — 2026-12-10 — Islands 11: three journeys as scene files, and the script that writes them / Islands 11: 세 여정의 장면 파일과 생성 스크립트
- **Added / 추가:** `tools/islands11.py` (Python standard library) writes six scene files into `example/`: three
  presets for Flexatone's binaural render `islands_11_space.wav` (465 s), each full length and as a 90 s trial
  (`*_trial`, the same journey squeezed; it does not follow the piece's sections). Load a scene, then drop the WAV.
  Common frame: 0 – 22.5 s the pair (L, R) sits on the listener in open flat space at passthrough 1 (the file as it
  is); 22.5 – 53.5 s teleports from a fixed seed (1111) — listener only, sources only, both, listener only — while the
  passthrough falls to 0 and the pair opens to two points 1 m apart, 1.5 m in front; 53.5 – 426.8 s the journey, with
  stations on the piece's section starts and focus events on its brightness bursts; then flat space, passthrough
  back to 1 (436.5 – 452 s), the pair glides onto the listener unheard; the last 9 s are the file as it is.
  1 **dimension and boundary** (flat): n 3 → 2 → 1 → 3, torus → Klein bottle → room (the listener goes to a corner and
  back) → open, n → 4 → 5 → 3 with the pair leaving along w and v, a coda of fast passes with the head turning.
  2 **eight geometries** (3-D): (κ, τ) plane E³ → S²×R (the pair reaches the opposite point at 125 s) → E³ → Nil →
  S³ (opposite point at 191.2 s) → Nil → SL₂R~ → H²×R → E³, then the stretch family E³ → H³ → Sol → E³.
  3 **the fourth axis**: flat n 3 → 4; (κ, τ) plane × E: Nil×E → S³×E (opposite point at 125 s, then sliding along
  w) → E⁴; surface × surface E²×H² → H²×H² → E⁴; stretch family with w: H⁴ → Sol₀⁴ → E⁴; n 4 → 3.
  Islands 11용 장면 파일 여섯 개(프리셋 셋 × 전체·90초 시험판)와 생성 스크립트. 일치·통과 1로 시작해 텔레포트 구간을 거쳐
  여정을 다녀온 뒤 통과 1로 돌아옴.
- **Exaggeration / 과장:** the speed of sound is 0.3 × air (102.9 m/s), as in the piece's own Space render; written
  into `world.exaggerations` of every file. `world.reference.distance` is 1.5 m (the pair's arrival point is at unit gain).
- **Limits / 한계:** S²×S² and S²×H² are not in preset 3: with a moving pair they took 200 s and more per second of
  sound (one 0.3 s stretch ran over two minutes). S²×R and the 3-spheres are not neighbours on the (κ, τ) plane, so
  preset 2 goes back through E³ between them. A geometry is switched only where both sides are flat. The listener's
  head turns only in the flat open parts of preset 1 (elsewhere the pair orbits instead: a turning head makes every
  50 ms block a new world). The journey is quieter than the file (about −2 … −17 dB at the stations measured; the
  lowest in H²×R). A teleport of the sources is a move within 5 ms. Positions are sampled curves of at most 256 points.
- **Files / 파일:** `tools/islands11.py` (new), `example/islands11_*.microphony.json` (new, six), `README.md`
- **Data / 데이터:** none (the files use the scene format as it is; all 13 / 13 / 18 envelopes survive `normalizeScene`).
- **Checks / 점검:** `python3 tools/selfcheck.py` 111/111 passed (no engine code changed here). With the engine called
  in the page on a fresh origin (`measure.localhost:8137`) and two noise channels in place of the WAV: at 2 – 3 s and
  459 – 460 s the render of each full preset equals the input (0 difference); 0.3 s stretches at about 40 times of
  each full preset and 9 of each trial: no non-finite sample, no note other than the reach of the stretch family; the
  return (422 – 453.5 s) stays within −2.8 … +2.9 dB of the input and ends at 0 dB. Seams measured before writing:
  E³ = (κ, τ) at (0, 0) = stretch family at 0, E⁴ = each of them with w = surface × surface at (0, 0) (−170 dB or
  below). Found and fixed on the way: the pair of preset 1 ended its journey behind the listener and passed through
  it on the way back (+13.5 dB; the script now refuses that); the cell of preset 1 was smaller than the orbit
  ("outside the walls" note). Cost per second of sound (one thread, measured on 0.3 s): flat 0.3 – 4 s, torus and room
  16 – 19 s, S²×R 7 – 100 s, S³ 2 – 12 s, stretch family 4 – 12 s in 3-D and 11 – 45 s in 4-D, H² surfaces 2 – 9 s —
  a full render is roughly half an hour (1), about an hour (2), under an hour (3); estimates, not run.
  The trial of preset 2 was loaded into the app by a drop: sources, pair and envelopes appear, no console errors.
  **Not verified:** listening by ear (nothing here was heard, by anyone); a full render or export of any preset; the
  real `islands_11_space.wav` in these scenes (noise stood in for it); how a 5 ms teleport of the sources sounds;
  presets 1 and 3 opened in the app; whether the choices of place (opposite points, the fibre of Nil, the circle in
  Sol) sound as intended.
- **Flexatone impact / Flexatone 영향:** T3 / T8 for information: the scenes name Flexatone's file
  `islands_11_space.wav`; nothing in Flexatone changes. Log line in `docs/CROSS_PROJECT.md`.

## [0.22.0] — 2026-12-10 — Passthrough and pairs of sources: a binaural file heard as it is, then sent into the world / 통과와 음원 쌍: 바이노럴 파일을 그대로 듣다가 세계로 보냄
- **Added / 추가:** **passthrough** — a number per source, p ∈ [0, 1] (slider + number, envelope box): the share of
  the direct sound that is the signal itself, untouched (no delay, filter, distance loss or translation; channel 1 →
  left, 2 → right, mix → both; whatever the listener's yaw). The direct sound is the first path to arrive
  (`directPath`, `engine/pathengine.js`): it carries (1 − p) of the signal through the world; every other path (walls,
  the way round a closed world, extra geodesics) is untouched by p. A curve on p is exact per emission sample, like the
  gain. **Pairs** — `pair: { of, offset }`: a source that is at another one's position plus an offset at every time
  (motion and curves included); Signals → stereo → "two points moving together" places a stereo file so (R follows L).
  Moving either one moves both (`followPairs` in `ui/app.js`); the follower shares the leader's passthrough; the
  source panel has "moves with", the offset (envelopes) and a note. The viewport draws a follower's path.
  통과: 음원마다 직접음 가운데 신호 그대로인 몫(지연·거리·귀 처리 없음). 직접음의 나머지와 다른 경로는 세계를 지남.
  음원 쌍: 따라가는 음원 = 이끄는 음원 + 간격. 스테레오 파일을 "함께 움직이는 두 점"으로 놓을 수 있음.
- **How / 방법:** `engine/render.js`, the one place where sound does not go through the world: the passthrough is added
  to the output at zero delay; a fixed source with a constant p gets one response with the direct path scaled by
  1 − p, a curve gets two (the world without the direct path on x, the direct path alone on (1 − p)·x); a moving
  source is rendered with `direct: 'skip'` and again with `'only'`. A flat curve counts as a constant. In a block
  (world-at-emission-time) render the passthrough is weighted like everything else, so the runs add up to it once.
- **Limits / 한계:** not physics: between 0 and 1 the undelayed file and the direct sound delayed by r/c mix and can
  comb; nothing is matched or compensated (on the listener the direct sound counts as 5 cm away, ≈ 26 dB above the
  1 m level). A moving source picks its direct path again every trajectory segment (5 ms): when another path becomes the
  first, the choice jumps. Near a focus of a sphere factor only the first of a pair of sub-paths counts as direct. With
  a wall listener "direct" is the nearest patch's path. The impulse-response graph shows the world alone. The
  pair's offset is a difference of coordinates, not a geodesic distance. The test signal (Listen → test) uses p at the
  playhead, as the rest of the frozen scene (to both ears: the test source is a mix).
- **Files / 파일:** `js/core/scene.js`, `js/core/envelope.js`, `js/engine/pathengine.js`, `js/engine/render.js`,
  `js/ui/app.js`, `js/ui/viewport.js`, `js/core/i18n.js`, `js/selfcheck/checks.js`, `README.md`
- **Data / 데이터:** `SCENE_VERSION` unchanged (1). New source fields: `passthrough` (0 … 1, default 0, clamped) and
  `pair: { of, offset: [x, y, z, w, v] }` (absent by default). A follower's position is rewritten from its leader's,
  its motion set to fixed and its passthrough to the leader's; a link to a missing source or to a follower is
  dropped; envelopes on a follower other than its gain and offset are dropped. Older files load unchanged (checked:
  a source gets `passthrough: 0` and no pair).
- **Checks / 점검:** `python3 tools/selfcheck.py` 111/111 passed (three new: p = 0 and a flat curve at 0 are the plain
  render (0 difference); a stereo pair on the listener in open space at p = 1, head turned 40°, gives back the file
  (0 difference); in a room p = 1, 0.5 and a mix source equal file + room − p·(free-space render), a curve 1 → 0 under a
  wall-absorption envelope too (≤ 1.3·10⁻⁷ of peak); a moving source at 1 = file + room − free (7·10⁻⁸); pairs: offset
  kept under orbit and curves, bad links dropped, passthrough shared, file round trip, older source unchanged). In the
  app (fresh origin `passcheck.localhost:8137/?new`, a 3 s stereo WAV made in the page and dropped): "two points moving
  together" makes L and R with R following; p typed as 1 moves the slider; moving R by +2 m in x moved L by +2 m; the
  passthrough envelope box opens its strip and takes `0 1; 1.5 0; 3 1`; a scene-mode preview rendered; one undo
  removed the curve (whether that was one step or two was not checked); Korean labels; no console errors.
  **Not verified:** listening by ear (the sound itself was checked only by the self-checks); islands_11_space.wav (89 MB)
  in the app; dragging a follower in the viewport or with the arrow keys (same `changed()` path as the field, not
  exercised); a full WAV export; curved geometries and switch tracks with passthrough (only flat worlds were checked).
- **Flexatone impact / Flexatone 영향:** T3 (WAV in) and T4 (scene file): new source fields `passthrough` and `pair`;
  a binaural render from Flexatone can now be played unchanged and then sent into the world. Log line in
  `docs/CROSS_PROJECT.md`; nothing needed in Flexatone now.

## [0.21.0] — 2026-12-10 — Switch tracks: geometry, shape and the flat axis change within one scene / 전환 트랙: 한 장면 안에서 기하·모양·평탄한 축이 바뀜
- **Added / 추가:** **switch tracks** — choices of the scene that change over emission time, as a staircase (each value
  holds until the next point): the geometry (`world.geometry.type`), the flat axis w (`world.geometry.flatAxes`), the
  shape (`world.shape.type`), the boundary of each axis (`world.shape.axes.0/1/2`), the listener type and the
  translation (stereo ↔ binaural; the head model stays as chosen). A box after the select / check, as for numbers:
  ticked, the control shows the value at the playhead and stays still, and a strip opens under the row (click = add a
  switch to the next value, drag a mark = move it, double-click a mark = remove it, a list sets the value from the
  chosen mark on, text `0 euclid; 60 sphere; 150 nil`). The panels and the viewport show the world at the playhead
  and are rebuilt when the playhead crosses a switch (not while a panel control has the focus); a track's row stays
  visible in worlds where that choice has no say (shape, flat axis), so it can still be edited. The timeline marks
  each switch. Numbers keep their own envelopes under any switch (radius, κ, τ, rates, sizes read at the same time).
  전환 트랙: 기하, 평탄한 축 w, 모양, 축 경계, 청자 종류, 번역(스테레오 ↔ 바이노럴)이 방출 시각에 따라 계단처럼 바뀜.
  선택 칸 옆 상자로 켜고, 띠에서 전환 추가·이동·삭제, 목록으로 값 지정, 글자 입력. 패널·뷰포트는 재생 머리 시각의 세계.
- **How it sounds / 소리:** through the existing "world at emission time" blocks (`renderScene`): a switch is a
  crossfade one block long (50 ms; preview 100 ms); a sound already travelling keeps the world it was emitted into.
  Runs of blocks with the same choices and numbers are still rendered as one. No new playback path.
- **Not continuous / 연속이 아닌 것:** coordinates are not converted — the same numbers name another point in another
  geometry, so a source can jump in distance and direction; n, the filter basis and the reference level follow the new
  world. A position inside a room that a switch makes lie outside the walls is left where it is and rendered as it is,
  with a note ("outside the walls … first at t"). A world that refuses the listener (wall listener in a world that
  opens) stops the render with the error and the time. Written in `core/envelope.js` and README.
  좌표는 변환하지 않음(기하가 바뀌면 같은 수가 다른 점). 벽 밖에 놓이면 옮기지 않고 알림, 청자를 받을 수 없는 세계면 시각과 함께 오류.
- **Limits / 한계:** the axis-boundary rows are shown only while the playhead is in flat space (their tracks still
  run everywhere); `blend.from / to / on`, the wall material, the head model and the medium preset are not switchable
  yet; a moving playhead during a test-signal preview rebuilds the panels at each switch it crosses.
- **Files / 파일:** `js/core/envelope.js`, `js/core/scene.js`, `js/core/i18n.js`, `js/engine/render.js`, `js/ui/app.js`,
  `js/ui/envelope.js`, `js/ui/timeline.js`, `styles.css`, `js/selfcheck/checks.js`, `README.md`
- **Data / 데이터:** `SCENE_VERSION` unchanged (1). The `envelopes` list is widened, no new field: an entry whose path
  is one of `SWITCHES` (`core/scene.js`) is a switch track `{ path, on, step: true, points: [[t, value], …] }`, values
  from that choice's list (strings; 0 / 1 for the flat axis); `step` is recomputed from the path on load; values
  outside the list are dropped, an entry left without points is dropped. Older files load unchanged (checked: numeric
  entries get no `step`). A build before this one drops the string tracks of a newer file and would read a flatAxes
  track as a straight line between 0 and 1. Reason for widening `envelopes` rather than a new field: one list for
  undo, autosave, save / load, the world key and the block render, which already handle it.
- **Checks / 점검:** `python3 tools/selfcheck.py` 108/108 passed (two new: staircase values, dropped values, file round
  trip, older file unchanged, world key with numbers and switches; a constant track changes nothing (0.0 difference),
  room → S³ at 0.8 s equals the crossfade of the two renders with the run weights (3·10⁻⁸ of peak), a wall listener in a
  world that opens names t = 0.50 s, the outside note). In the app (fresh origin `switchcheck.localhost:8137/?new`):
  geometry track euclid → S³ → Nil, flat-axis track 0 → 1 (the w row appears at 1.5 s, gone at 0.5 s), shape track
  room → free, a synth heard in scene mode across E³ → S³ → stretch family → E³; undo / redo of a track, Korean labels;
  no console errors. **Not verified:** a long full render (export) through many switches, switches on the axis
  boundaries, listener and translation in the app (only in code paths shared with the checked ones), touch input.
- **Flexatone impact / Flexatone 영향:** T4 (scene file): `envelopes` may now carry switch tracks with string values —
  log line in `docs/CROSS_PROJECT.md`; nothing needed in Flexatone now.

## [0.20.0] — 2026-12-10 — Uniform form at the foci of a sphere / 구면 초점의 균일 근사
- **Added / 추가:** `engine/focus.js`. Near a focus of a sphere factor (S²×R, S²×E² by lift or by surface × surface,
  S²×H², S²×S²; the (κ, τ = 0) plane on its S² side) the two geometric arrivals that meet there are replaced by
  Hilb's uniform form P_l(cos ψ) ≈ √(ψ/sin ψ)·J₀((l+½)ψ): a mean over the converging rays, taken as M Gauss–Chebyshev
  sub-paths (M = 192 in air at 48 kHz, so that it holds up to 20 kHz) on new half-order kernels. On the focal line it
  is finite and grows as √f, as the true field does; away from it it turns back into the two arrivals. Used within
  W = 1 m of the focus (0.3 m with two spheres), blended into the arrivals over W/2 … W. Sub-paths arrive from all
  round the focus (direction spread). 구면 인수의 초점 근처에서 두 기하 음향 도착을 힐브의 균일 근사로 바꿈.
- **Changed / 변경:** `engine/basis.js`: per sphere factor a half-order level (each term's own kernel × an exact
  √(iω) without a leak, as it is and turned); `pathGains` / `turnPath` take the level; `pathStrength` counts a
  sub-path M times so a path budget keeps or drops a focus pair whole. `buildBasis(world, sr, { halves })`, with
  `sphereFactors(world)` from `engine/geometry.js` (called in `render.js`). S²×R and focal worlds now have twice as
  many kernels per band (S²×R 2 → 4, S²×E² 4 → 8, S²×S² 4 → 12). `engine/pathengine.js` `staticIR` skips the
  convolution of kernels no path reached (an S²×R IR far from the focus: 2.3 s → 0.8 s, after the new kernels had
  made it slower). `render.js` leaves silent paths out of the monitor markers. `engine/lift.js` reads the sub-paths
  through its bare basis and writes them at the 4-D length.
- **Result / 결과 (vs the exact field):** S²×R on the focal line (R 2–3 m): 2.1–3.1 % at 100 Hz, 0.7–1.2 % at 300 Hz,
  0.2–0.3 % at 1–3 kHz, where geometric acoustics alone (5 cm floor) was off by 70–210 % (prototype); S²×H² on the
  focal surface 0.6 % at 300 Hz, 0.2 % at 1 kHz; S²×S² 6 cm from a focal surface 0.4 %, on both at once 0.8 %.
  초점선 위에서 100 Hz 2–3 %, 1 kHz 0.3 % (기하 음향만으로는 70–210 % 어긋났음).
- **Not done / 하지 않은 것:** S²×S² gets the uniform form on the first focus pair of each sphere only (the product of
  two lists of sub-paths for every lap would be too long): right on a focal surface the later laps keep the 5 cm
  floor (6.5 % off there at 1 kHz). Just outside W geometric acoustics is back with its own 1/(8kRψ) error (4 % at
  300 Hz in the S²×S² blend at Rψ = 0.25 m). The fold caustics of Nil, SL₂R~, Sol, the solvable family and the
  Berger spheres (τ ≠ 0) are untouched. With a tight path budget (moving sources in a heavy preview) a focus pair
  can be cut at the budget's edge. S²×S² IRs carry several thousand path slots (63 sub-paths per sphere besides the laps; capped at 20,000).
- **Files / 파일:** `js/engine/focus.js` (new), `js/engine/basis.js`, `js/engine/geometry.js`, `js/engine/surfaces.js`,
  `js/engine/lift.js`, `js/engine/render.js`, `js/engine/pathengine.js`, `js/selfcheck/checks.js`, `js/core/i18n.js`,
  `README.md`
- **Data / 데이터:** none (no scene field; the sound near a focus changes)
- **Checks / 점검:** `tools/selfcheck.py` 106/106 passed. New: "S²×R on and near the focal lines" (mode sum, 6
  positions incl. on the line, blend and even focus, 100 Hz – 3 kHz), "S²×S² on and near the focal surfaces" (double
  mode sum, 4 positions), two S²×H² focus cases in the exact-resolvent check. These measure pressure without ears
  (`pressureOf`: sub-paths are not in the median plane, so (L+R)/√2 of the stereo pan is not the pressure).
  Adjusted: the basis-layout check (modes 4 / 8 now) and the "paths followed back end at the source" check
  (skips sub-paths and silent slots). App (`focuscheck.localhost:8138`): S²×R, R 3 m, source 2 cm from the
  listener's antipode — IR computed (742 ms, 6,984 paths, peak 0.8 dBFS vs −18.5 dBFS away from it), markers fan
  out round the focus, Play runs, no console errors. Not checked: listening; a moving source crossing the zone
  (only through the existing moving-vs-fixed checks); 44.1 / 96 kHz.
- **Flexatone impact / Flexatone 영향:** none (no touch point changes: formats, units, scene file as before; only the
  sound near a sphere's focus).

## [0.19.0] — 2026-12-10 — The stretch family: H⁴, Sol⁴, Nil⁴ and a path from H³ to Sol to Nil / 늘임 가족: H⁴, Sol⁴, Nil⁴, 그리고 H³–Sol–Nil 사이
- **Added / 추가:** geometry **"stretch family"** (`type: 'solvable'`, `engine/solv.js`): ds² = dz² + |e^(−zA)·dx|²,
  A = −diag(stretch) + shear. Going along z stretches or squeezes each other axis at its own rate, and a shear tilts
  one into the next. Three dimensions (x, y): equal rates H³, opposite Sol, one alone H²×R, shear alone Nil. With
  "axis w is a fourth axis" (x, y, w): H⁴, H³×E, Sol×E, Sol₀⁴ (a, a, −2a), the Sol⁴ family (rates adding up to 0),
  H²×E², Nil×E, Nil⁴ (both shears). Every setting between is a homogeneous space as well, so H³ and Sol — which are
  off the (κ, τ) plane — are now joined to each other, to Nil and to H²×R by sliders. World panel: a "set to" list of
  the named ones (at rate 1 / radius), a slider and number per rate (each can be enveloped), and a line saying which
  geometry the rates make. 4-D count: lift 8 + surfaces 3 + H⁴, Sol₀⁴, Sol⁴ family, Nil⁴ here.
  늘임 가족: z 방향으로 갈수록 나머지 축이 저마다 늘어나고 줄어들고 밀리는 공간. 3차원에서 H³·Sol·H²×R·Nil이 슬라이더로
  이어지고, w를 넷째 축으로 쓰면 H⁴, Sol₀⁴, Sol⁴ 가족, Nil⁴와 나머지 × 직선.
- **How / 방법:** each space is a group whose own motions keep the metric, which brings the listener to the origin.
  Geodesics are integrated in the moving frame (ζ′ = −s·A·ζ − p, s′ = −p·A·p, p′ = s·Aᵀ·p; no exponentials on the
  way) and found by shooting, as `engine/sol.js` does: the miss at the k-th passing of the source's height on a grid
  of directions, Newton's method with n − 1 neighbours, which give the spreading J and the focal count μ;
  pressure (−i)^μ/√|J| with the dimension terms of `engine/basis.js`.
- **Limits / 한계:** geometric acoustics (leading term); paths up to 14 / (largest rate), at most 16; a path between
  grid points can be missed (coarser grid in four dimensions and with shear); a focal surface where the bundle closes
  in two directions at once is not counted. **Slow:** one search takes about 0.1 s without shear, 0.2 s with shear
  in three dimensions, 0.5 s in four with shear; a moving source searches again every 8 / 16 / 64 positions.
  Positions are in the family's own coordinates, not the ones the named H³, H²×R, Nil entries use (same spaces,
  another point for the same numbers). S³, S²×R, SL₂R~ are not in the family. Sol₀⁴, Sol⁴, Nil⁴ have no exact
  reference here: checked as geodesics of the metric only. No blend box: the sliders are the blend. In four
  dimensions the picture draws no path curves (as for surface × surface).
- **Files / 파일:** `js/engine/solv.js` (new), `js/engine/geometry.js`, `js/engine/basis.js`, `js/core/scene.js`,
  `js/core/i18n.js`, `js/ui/app.js`, `js/ui/viewport.js`, `js/selfcheck/checks.js`, `README.md`
- **Data / 데이터:** `SCENE_VERSION` unchanged. New: `world.geometry.type: 'solvable'`, `world.geometry.stretch`
  (3 numbers, 1/m, default [0.1, −0.1, 0], ±1), `world.geometry.shear` (2 numbers, 1/m, default [0, 0], ±1);
  `flatAxes: 1` there means w is the family's fourth axis. Older files load unchanged (checked).
- **Checks / 점검:** `python3 tools/selfcheck.py` 104/104 passed (other sessions' checks included). Three new checks.
  (1) Three dimensions: zero rates = flat; H³ length against the half-space formula and J against (sinh(a·d)/a)²
  for two rates; H²×R length and J against the closed form; Sol against `engine/sol.js` for four sources (1, 1, 6, 2
  paths, 1.5e-4); Nil against `engine/nil.js` for four sources (1, 1, 3, 3 paths, 1e-4). (2) Four dimensions: zero
  rates = flat n = 4; H⁴ length and J against (sinh(a·d)/a)³; H³×E, Sol×E (6 paths), Nil×E (3 paths) against the
  same spaces built with a flat axis — delay and every kernel gain, focal turns included (≤ 1e-4). (3) Sol₀⁴, Sol⁴,
  Nil⁴, two points between and a 3-D point between Sol and Nil: every path followed back by `expMap` ends on the
  source (≤ 1e-8 of its length), `distance()` is the shortest path, J is the same from either end (≤ 2e-5), J → L^(n−1)
  for a near source; Sol₀⁴ render: moving = fixed (6e-4), constant envelopes on two stretches and a shear change
  nothing (0); scene file defaults and clamps. In the app (fresh origin, port 8138): stretch family → H³ → fourth
  axis → Sol₀⁴ → Nil⁴ → back to three dimensions → Sol; lists, rows, envelope boxes and the "here" line as expected,
  Korean labels read, console clean. **Not checked:** by ear; envelopes that move a rate over time (only constant
  ones); a moving source in four dimensions with shear (speed and continuity); sources far enough for many paths in
  Sol⁴ / Nil⁴ (three sources each, one path each); the listener's view and the space lattice in this geometry
  (they go through the same `expMap`, not opened); walls or folded worlds (not offered for curved geometries).
- **Flexatone impact / Flexatone 영향:** for information (T4): a new geometry type and two fields in the scene file;
  nothing Flexatone writes or reads changes. Logged in `docs/CROSS_PROJECT.md`.

## [0.18.1] — 2026-12-10 — Exact references for the spaces with a hyperbolic plane / 쌍곡면이 든 공간의 정확한 기준
- **Added / 추가:** self-checks that compare the path sum with the exact field (the resolvent at a damped frequency)
  for H²×R, S²×H², E²×H² and H²×H², which until now had nothing to be compared with. The H² part is the resolvent
  of −Δ − 1/(4R²), Q_{μ−½}(cosh(d/R))/(2π) with μ = −iR√z (Legendre Q by its series in e^{−2η}, complex ln Γ by
  Lanczos); the other factor is summed (S², Legendre P) or integrated (E²: J₀; R: cos; H²: conical functions by the
  Mehler integral) over its spectrum. A separate check tests the reference itself: the Q series against its integral
  (3e-14), H²×R by both orders of integration (7e-11), H²×H² with the two planes exchanged (1e-10).
  H²×R, S²×H², E²×H², H²×H²에 비교할 정확한 해가 생김(레졸벤트). 기준 계산 자체도 두 갈래로 대조.
- **Result / 결과:** geometric acoustics is within 0.24 % (H²×R, 200 Hz – 2.5 kHz) and 0.7 % (the three
  four-dimensional ones, 300 Hz – 1.5 kHz, radii 2–5 m). The error falls as 1/f: measured once at lower frequencies
  (not kept in the checks) H²×H² at R 2, 3 m gave 6.75 % at 50 Hz, 3.38 % at 100 Hz, 1.69 % at 200 Hz; E²×H² 3.9 %
  and H²×R 3.0 % at 50 Hz; S²×H² 11 % at 50 Hz with the source 0.74 rad from the sphere's focal point (the S² focal
  limit, not the H² part). 오차는 1/f로 줄어듦: 300 Hz 이상에서 1 % 미만, 50 Hz에서 수 %.
- **Changed / 변경:** file headers (`engine/geometry.js`, `engine/surfaces.js`), README and the H²×R and
  surface × surface hints say what is now checked and how far.
- **Files / 파일:** `js/selfcheck/checks.js`, `js/engine/geometry.js`, `js/engine/surfaces.js`, `js/core/i18n.js`,
  `README.md`
- **Data / 데이터:** none
- **Checks / 점검:** `tools/selfcheck.py` 103/104 passed. The new ones pass: "exact references on H²", "H²×R: … exact
  resolvent", "S²×H², E²×H², H²×H²: … exact resolvent" (≈ 8 s). The one failure is not from this update:
  `[solvable] Sol₀⁴, Sol⁴, Nil⁴ …` — "Nil⁴: distance() = shortest path: got 13.639, expected 13.639 ± 1e-9", in
  `js/engine/solv.js`, which is new, untracked, and was being written by another session during this one.
  Not checked: no UI was opened (only two hint texts changed); the low-frequency numbers above come from one
  temporary run and are not repeated by the checks; Nil and SL₂R~ still have no exact reference.
- **Flexatone impact / Flexatone 영향:** none (no touch point: no sound changes, only checks and texts)

## [0.18.0] — 2026-12-10 — Blend across the two four-dimensional planes / 4차원 두 평면에 걸친 보간
- **Added / 추가:** "blend between two geometries" now works for **surface × surface** too: the line between two of
  E⁴, S²×E², H²×E², S²×S², S²×H², H²×H² on the (κ₁, κ₂) plane at the radius given. In four dimensions (flat axis on,
  or surface × surface) the two lists of ends are one list of nine — the (κ, τ) plane × E: E⁴, S³×E, S²×E², H²×E²,
  Nil×E, SL₂R~×E; the (κ₁, κ₂) plane: E⁴, S²×E², H²×E², S²×S², S²×H², H²×H². The planes are joined along the three
  they share. A blend stays on one plane: an end that shares no plane with the other one is greyed out, and picking
  the ends moves the world to the plane they are on (geometry type and flat axis are set for you). To go from S³×E
  to S²×S², blend to S²×E² first, then on from there. Turning the blend on in a surface × surface world starts from
  the named geometry its curvatures are nearest to.
  곡면 × 곡면에서도 보간. 4차원에서는 끝점 목록이 아홉 개로 합쳐지고, 두 평면은 E⁴, S²×E², H²×E²에서 이어짐.
  보간은 한 평면 안에서만 되며, 끝을 고르면 세계가 그 평면으로 옮겨짐.
- **Changed / 변경:** `core/scene.js`: `SURFACE_BLEND`, `surfaceBlendPoint`, `blendSurfaces`, `blendPlane`;
  `normalizeScene` keeps `blend.on` for `'surfaces'` and recomputes κ₁, κ₂ from it; an end that is not on the world's
  plane falls back (`'euclid'`, and `'nil'` or `'s2s2'`). Three-dimensional blends and their list are as before.
- **Limits / 한계:** no straight line between the planes away from the joint (S³×E, Nil×E, SL₂R~×E with S²×S²,
  S²×H², H²×H²): nine pairs. H³×E and Sol×E stay off both planes, as H³ and Sol do in three dimensions. Each point of
  a blend carries the limits of its plane (`engine/fibered.js`, `engine/lift.js`, `engine/surfaces.js`).
- **Files / 파일:** `js/core/scene.js`, `js/core/i18n.js`, `js/ui/app.js`, `js/selfcheck/checks.js`, `README.md`
- **Data / 데이터:** `SCENE_VERSION` unchanged. `world.geometry.blend.from` / `.to` may now also be `'s2s2'`, `'s2h2'`,
  `'h2h2'` (in a `'surfaces'` world, where `'euclid'`, `'s2r'`, `'h2r'` mean E⁴, S²×E², H²×E²); `blend.on` is kept for
  `'surfaces'`. Older files load and sound as before (checked: an older (κ, τ) blend gives the same κ, τ).
- **Checks / 점검:** `python3 tools/selfcheck.py` 98/98 passed at the last run (other sessions' checks included). One
  new check: the six named points of the (κ₁, κ₂) plane and a midpoint; S²×S² → H²×H² at 0.5 is flat E⁴ (7e-17);
  at the joint the two planes give the same sound (S³×E → S²×E² at 1 against S²×E² → S²×S² at 0: 6.7e-9; H²×E²:
  1.3e-7); neighbouring points have neighbouring first arrivals; of the 81 pairs exactly those nine share no plane;
  ends off the plane fall back; an older blend is untouched. In the app (fresh origin on port 8138, English): S³ →
  flat axis → blend: S²×S², S²×H², H²×H² greyed while the other end is S³×E; "to" = S²×E² frees them; "from" =
  S²×S² moves the world to surface × surface with S³×E, Nil×E, SL₂R~×E greyed; "from" = H²×E², "to" = E⁴ moves it
  back with the flat axis on, 1 path; console clean. **Not checked:** the blend slider dragged by hand and by ear;
  turning the blend on from a free surface × surface world; Korean text on screen (keys exist in both languages);
  undo / redo across a change of plane.
- **Flexatone impact / Flexatone 영향:** none (no change to axes, units, times or audio; only names inside
  `world.geometry.blend`).

## [0.17.0] — 2026-12-10 — Space lattice apart from the paths, sphere size and line width / 경로와 분리한 공간 격자, 구 크기·선 굵기
- **Added / 추가:** a **space lattice** in the monitor, in every geometry, apart from the sound paths
  (`js/ui/lattice.js`): the points of a flat lattice around the view centre, spaced like the floor grid (11³ points),
  carried into the world along geodesics (the exponential map, normal coordinates). In flat space they sit on
  the coordinates exactly; S³ draws them together towards the opposite point (stops at πR), H³ spreads them, Nil and SL₂R~
  twist them. Light-bar controls **Lattice: Spheres [size px] · Lines [width px]** / **격자: 구 [크기] · 선 [굵기]**: the
  spheres and the lines toggle separately (both off by default), the sizes are pixels, and none of it is saved in the scene.
  The model's limits are in the file header: lines that miss the centre are images of straight lines, not geodesics.
  모든 기하에서 경로와 별개로 공간 격자(측지선으로 옮긴 평탄 격자) 구·선을 따로 켜고 끄며 크기·굵기 조절.
- **Changed / 변경:** 0.15.0's image-dot changes are taken back. Curved worlds again draw no image dots on the paths, and the
  "Image grid" toggle and `js/ui/imagemesh.js` are removed (replaced by the lattice). 0.15.0의 상 점 변경은 되돌림.
- **Files / 파일:** `js/ui/lattice.js` (new), `js/ui/imagemesh.js` (removed), `js/ui/viewport.js`, `js/ui/app.js`,
  `js/core/i18n.js`, `js/selfcheck/checks.js`
- **Data / 데이터:** none
- **Checks / 점검:** `tools/selfcheck.py` 97/97 passed. New check "space lattice": in flat space 1331 points lie on the coordinates
  (3630 lines), and in S³, H³, Nil, SL₂R~ and S²×R each point's distance from the centre equals its flat length (1e-4 m), with
  S³ not past πR. In the app on its own port (8139): Nil and S³ (R = 10) with spheres and lines on, size 5 px / width 1.5 px
  applied, no console errors. Not checked: flat, Sol, H²×R and (κ, τ) by eye; the outside (shape) view; speed on slow machines
  (the lattice is cached per geometry, view centre and grid step).
- **Flexatone impact / Flexatone 영향:** none (viewport drawing only)

## [0.16.0] — 2026-12-10 — Four dimensions: surface × surface / 4차원: 곡면 × 곡면
- **Added / 추가:** World → geometry → **"surface × surface (κ₁, κ₂) — 4 dimensions"**: (x, y) lie on a surface of
  curvature κ₁ and (z, w) on one of curvature κ₂ (sphere, plane or hyperbolic plane each). The (κ₁, κ₂) plane holds
  S²×S², S²×E², S²×H², E⁴, E²×H², H²×H² and everything between; two sliders and a line that names where you are.
  New `engine/surfaces.js`: a path is one geodesic of each surface run together, L = √(ℓ₁² + ℓ₂²), the flat n = 4 loss
  at L times √(ℓ₁/S₁)·√(ℓ₂/S₂), focal count μ₁ + μ₂; on spheres every pairing of the two surfaces' paths arrives
  (capped at 20 000 paths, with a note). With 0.12.0 that makes 11 of the 19 four-dimensional geometries.
  곡면 × 곡면: (x, y)는 곡률 κ₁, (z, w)는 곡률 κ₂의 곡면 위. 경로는 두 곡면의 측지선을 함께 가는 것.
- **Changed / 변경:** `expMap` and `distance` (`engine/geometry.js`) know the new geometry (`expMap` takes an optional
  w part of the direction and returns w when the output has room); `core/scene.js` `curvedDims(world)` = number of
  coordinates a curved world uses. In the viewport the wavefront starts from the source's full position.
- **Fixed / 수정:** **regression of 0.12.0, mine:** the listener's view (`ui/inside.js`) builds its own stand-in basis,
  which lacked the new `terms` field, so `turnPath` did nothing there — images lost their focal-line count (colour)
  and sign in S²×R, Nil, SL₂R~ and the (κ, τ) plane. The stand-in now always has the turned kernel, which also ends
  an older fault: in Sol and in a sound-speed field a turned path wrote into the next path's slot. A check now
  covers the focal-line count in the listener's view.
  0.12.0에서 제가 낸 회귀: 청자 시점이 초점선 횟수(색)와 부호를 잃던 것. Sol·음속장에서 옆 경로 자리에 쓰던 오래된 결함도 함께 수정.
- **Limits, written into `engine/surfaces.js` / 한계:** leading term of geometric acoustics for
  u_tt = c²(Δu − (κ₁ + κ₂)·u/4); exact only for κ₁ = κ₂ = 0; wrong on focal surfaces (source straight above the
  listener's point or its opposite point on a sphere), where the spreading is floored at 5 cm. Open space, point
  listener. The w part of a direction is not heard. In the picture, arrivals are marked where they seem to come from
  instead of being drawn as curves (a marker does not carry the w part of its direction); light and wavefront are
  those sent out with no w part; the listener's view looks along w = 0. No blend between named geometries yet, and
  no flat axis on top (that would be five dimensions).
- **Files / 파일:** `js/engine/surfaces.js` (new), `js/engine/geometry.js`, `js/engine/basis.js`, `js/core/scene.js`,
  `js/core/i18n.js`, `js/ui/axes.js`, `js/ui/app.js`, `js/ui/viewport.js`, `js/ui/inside.js`,
  `js/selfcheck/checks.js`, `README.md`
- **Data / 데이터:** new values with defaults, `SCENE_VERSION` unchanged: geometry type `'surfaces'`,
  `world.geometry.kappa2` (0.04, clamped to ±4; used by `'surfaces'` only, which reads `kappa` as κ₁). Older files
  load and sound as before; an older build reads a `'surfaces'` file as flat space.
- **Checks / 점검:** `python3 tools/selfcheck.py` 97/97 passed at the last run (other sessions' checks included). Four
  new: κ₁ = κ₂ = 0 equals flat n = 4 (7e-17); κ₂ = 0 equals the lifted S²×E² and H²×E² of 0.12.0 (≤ 1.4e-8 of the
  peak); S²×H² = H²×S² with the coordinates swapped; **S²×S² against its double mode sum**, within 1.08 % (three
  placements, 300–1500 Hz, away from focal surfaces); H²×H²: one arrival at the length from the hyperbolic law of
  cosines with the stated level; every path followed back with `expMap` ends at the source, shortest path =
  `distance`, exchange of source and listener, moving = fixed source (S²×S², S²×H², H²×H², E²×S²); the listener's
  view keeps the focal-line count in S²×R. In the app (a fresh origin on port 8138, English): chose the geometry →
  two sliders and "here: H² (5 m) × S² (5 m)", w fields, preview with 43 paths, wavefront, flash, listener's view
  and outside view ("no outside shape") all draw, console clean. **Not checked:** S²×H², E²×H², H²×H² against an
  exact solution (none worked out); the level on or near a focal surface; the path cap note in the app; Korean
  text on screen (the keys exist in both languages); WAV export and binaural with this geometry; by ear.
- **Flexatone impact / Flexatone 영향:** T4 (units and axes): in a `'surfaces'` world z and w are coordinates on a
  second surface; log line added in `docs/CROSS_PROJECT.md`. Nothing needed in Flexatone now.

## [0.15.0] — 2026-12-10 — Image dots in every geometry, image grid toggle / 모든 기하에 상 점, 상 격자 켜고 끄기
- **Note / 참고:** taken back and replaced in 0.17.0 (space lattice). 0.17.0에서 되돌리고 공간 격자로 대체.
- **Added / 추가:** the amber image dots (where each arrival seems to come from: its arrival direction × the length it
  travelled) are now drawn in curved geometries too (S³, H³, S²×R, H²×R, Nil, SL₂R~, Sol, (κ, τ)), next to the bent
  geodesics; the direct path is marked as well, since there that place is not the source. Not drawn in the outside
  (shape) view. A new monitor toggle **Image grid / 상 격자** (off by default, not saved in the scene) draws thin lines
  between neighbouring images — the relative neighbourhood graph (`js/ui/imagemesh.js`): two images are joined when no
  third one is nearer to both, so a flat lattice shows its lattice lines without diagonals.
  곡면 기하에서도 상 점(도착 방향 × 지나온 길이)을 그림. 새 토글 "상 격자": 이웃한 상끼리만 잇는 얇은 선.
- **Files / 파일:** `js/ui/imagemesh.js` (new), `js/ui/viewport.js`, `js/ui/app.js`, `js/core/i18n.js`, `js/selfcheck/checks.js`
- **Data / 데이터:** none
- **Checks / 점검:** `tools/selfcheck.py` 93/93 passed (including the new "image grid: a lattice is joined along its
  shortest edges only" — a 5×4×3 box lattice gives exactly its 133 axis edges). In the app (fresh origin, port 8139):
  flat box room with the grid on, S³ and Nil free space — dots and lines drawn, no console errors. Not checked: the other
  curved geometries one by one, wall / generator-list shapes in curved worlds, performance with 600 markers on slow
  machines (the graph is cached per render). The grid looks at each image's 14 nearest only, so the ragged edge of the
  cloud can get a few extra lines (written in the file header).
- **Flexatone impact / Flexatone 영향:** none (viewport drawing only)

## [0.14.0] — 2026-12-10 — Envelopes on every number; double-click a slider for its default / 모든 수에 엔벨로프, 슬라이더 더블클릭 = 기본값
- **Added / 추가:** an **envelope box** after every number field that shows a scene number (sources, world, medium,
  listener, render length — 21 in the default scene): ticked, the number follows a breakpoint curve over emission time;
  the field shows the value at the playhead and an editor strip opens under the row (click = add, drag = move,
  double-click = remove, or `time value; …` as text). **Double-click a slider** (dimension, κ, τ, blend t, listening
  level) to put it back to its default. Test listening hears the scene frozen at the playhead; scrubbing re-renders.
  The viewport draws an envelope-driven source's path and where it is at the playhead.
  숫자 칸마다 엔벨로프 상자(시간에 따른 꺾은선, 행 아래 편집 띠), 슬라이더 더블클릭 = 기본값, 테스트 듣기는 재생 머리 시각의 장면.
- **How it renders / 렌더 방식:** source gain exact (the signal times the curve), source position and motion exact (read
  at every trajectory sample, Doppler included); all else "world at emission time": 50 ms blocks (100 ms in the preview),
  raised-cosine weights adding to 1, neighbouring blocks with equal values rendered together. Limits written in
  `core/envelope.js`: sound in flight keeps the world it was emitted into, listener motion is a crossfade (no Doppler from
  the listener), faster changes are smoothed. Signal parameters (`signals.*`) are not offered (Flexatone's scope).
- **Manual / 매뉴얼:** `CLAUDE.md` §1 rule 7 — new number fields go through `num()` (envelope box comes with it), new
  sliders through `slider()` (double-click default), clamps in `normalizeScene`, a check that a constant envelope changes
  nothing. README section "Envelopes and sliders".
- **Files / 파일:** `js/core/envelope.js` (new), `js/ui/envelope.js` (new), `js/core/scene.js`, `js/engine/render.js`,
  `js/ui/app.js`, `js/ui/viewport.js`, `js/core/i18n.js`, `styles.css`, `js/selfcheck/checks.js`, `CLAUDE.md`, `README.md`
- **Data / 데이터:** new field `envelopes` (default `[]`), `SCENE_VERSION` unchanged; an envelope whose path no longer
  exists (source deleted, generator removed, motion type changed) is dropped on normalisation. Older files load unchanged.
- **Checks / 점검:** `python3 tools/selfcheck.py` 93/93 passed (re-run after the 0.13.0 preview work landed).
  Three new checks: envelope values / clamps / path finding (incl. the `slice()` trap: w and v both 0); gain curve =
  signal × curve and x curve = line motion (difference 0); a curve that does not change the sound adds up to the plain
  render, impulses at 0.1 s and 1.5 s hear α = 0.1 and 0.9 rooms, two chunks add to the whole (all < 1e-16 of peak).
  In the app (port 8138): 21 boxes, radius and wall-absorption envelopes edited by click and by text, value at the
  playhead follows, level and dimension sliders reset on double-click, scene-mode preview with a wall curve ran
  (1.5 s instead of 63 ms for 2 s of clicks), no console errors.
  **Not verified:** dragging points with the mouse (only click-to-add and text), listening by ear, long scenes with many
  changing blocks (cost grows with the number of distinct blocks), the full parallel render in the app with envelopes.
  The 0.13.0 background continuation of the preview (`engine/worker.js`, another session) renders the part after the
  first 20 s with the scene frozen at that time (`sceneAt(…, 'all')`), so envelopes after 20 s are not heard in the
  preview there; the full render is not affected.
- **Flexatone impact / Flexatone 영향:** T4 scene file — new field `envelopes`; log line added (for information).

## [0.13.0] — 2026-12-10 — Preview up to 9 minutes, computed on in the background / 9분까지 미리듣기, 뒤에서 이어 계산
- **Added / 추가:** the scene-mode preview length goes up to 540 s (9 min; was 60), and a loaded scene is fitted to
  the end of its signals up to that. After a change only the first 20 s are computed, as before with everything
  (motion, envelopes). When no source moves (motion or a position envelope), the Worker then computes the rest in
  10 s chunks, one per task, so a newer change cancels it at once; each chunk joins the playing sound as it arrives
  (the chunks overlap-add, tails included, on the sample grid). The rest hears the scene frozen at the end of the
  first 20 s: envelopes are held there, not followed. With a moving source the preview stops at 20 s and the stats
  line says so. The full render (export) still follows everything over the whole length. The stats line shows
  "computing on 60 / 180 s" while chunks come.
  / 미리듣기 길이 상한 540초(9분). 변경 뒤에는 앞 20초만 (움직임·엔벨로프 포함) 계산하고, 움직이는 음원이 없으면 Worker가
  나머지를 10초 조각으로 이어 계산해 재생 중인 소리에 붙임 (새 변경이 오면 즉시 취소). 이어지는 부분은 20초 시점의 장면으로
  고정 (엔벨로프는 따라가지 않음). 움직이는 음원이 있으면 20초까지. 전체 렌더(내보내기)는 모든 것을 따름.
- **Changed / 변경:** `ui/audio.js` plays a sound as several buffers on one gain (`play(…, { more, tag })`, `append`,
  `finish`, `playingTag`); `previewScene` takes `fade` (off for a head that chunks follow); the Worker answers
  `previewMore` messages (`engine/worker.js` header).
- **Limits / 한계:** auto level is set from the first 20 s, so a louder later part is not turned down by it (the output
  limiter still holds). A 9-minute preview keeps about 0.2 GB of chunks in memory, twice that while it plays. If a chunk
  arrives after its time (a slow world), its start is skipped rather than waited for.
- **Files / 파일:** `js/engine/worker.js`, `js/engine/render.js` (previewScene `fade` only), `js/ui/audio.js`,
  `js/ui/app.js`, `js/core/i18n.js`, `js/selfcheck/checks.js`
- **Data / 데이터:** none (the preview length is not part of the scene file)
- **Checks / 점검:** `tools/selfcheck.py` 92/92 passed, new: head (fade off) + three chunks of the frozen scene add up
  to one render of the 3 s window within −140.7 dB of the peak. In the app (port 8137): a 180 s stereo WAV → one request
  (length 20, total 180); head in 1.8 s, then 16 chunks at about 0.45 s each, the last marked done; playback ran past
  20 s (playhead 34 s, output RMS about −4.5 dB at 33–34 s). Two edits while chunks came: the old job stopped sending
  chunks and the new one started its own. No console errors. The test file and edits were undone. Not checked: listening
  for a click at the 20 s and chunk joins by ear (the self-check covers the sum), a scene with envelopes, a moving
  source's 20 s note on screen, memory use of a real 9-minute file.
- **Flexatone impact / Flexatone 영향:** none (preview only; scene file, WAV in / out unchanged).

## [0.12.0] — 2026-12-10 — Four dimensions: a curved geometry × a flat axis / 4차원: 휜 기하 × 평탄한 축
- **Added / 추가:** World → geometry → **"flat axis w on top (4 dimensions)"** for every curved geometry: x, y, z stay
  in the geometry and w is a straight axis across it. That is S³×E, H³×E, S²×E², H²×E², Nil×E, SL₂R~×E, Sol×E, and the
  whole (κ, τ) plane × E with its blend (8 of the 19 four-dimensional geometries, and what lies between six of them).
  Sources and the listener get a w coordinate; the viewport offers the axis choices it has for flat n = 4.
  New `engine/lift.js`: each path of the 3-D geometry (shadow length ℓ) becomes a path of length L = √(ℓ² + Δw²) with
  the flat n = 4 loss and kernels at L times the 3-D path's own factor ℓ/√|J₃|, the same focal-line count, and its
  direction shortened by ℓ/L. Works through the generator lists too (quotients of S³ and H³ × line).
  휜 기하마다 "평탄한 축 w 얹기 (4차원)": 3차원 기하의 경로(그림자 길이 ℓ)가 길이 √(ℓ² + Δw²)의 경로가 되고,
  평탄 n = 4의 감쇠·커널에 3차원 경로의 인수를 곱함. 19개 4차원 기하 중 8개와 (κ, τ) 평면 × 직선.
- **Changed / 변경:** `engine/basis.js`: where geodesics pass focal lines, every dimension term now has a copy turned by
  90° (kernel index = term + terms × turned) instead of the turned kernel replacing the dimension kernels, so n = 4 and
  focal lines can be together; `basis.terms` is new. The six places that moved a path to the turned kernel by hand
  (`geometry.js`, `fibered.js`, `nil.js`, `sl2.js`, `sol.js`, `field.js`) call one helper, `turnPath`. For n = 3 the
  kernels are the same as before. `geometry.js` `distance` takes w into account in a lifted world.
  The panels show the w field only when the sound uses it (before, a curved world with dimension 4 left over from a
  flat one showed an unused w).
- **Fixed / 수정:** path strength (`pathStrength`: which paths a moving source keeps under a budget, and the marker
  sizes of the monitor) counted only the unturned kernel, so a path that had passed an odd number of focal lines had
  strength 0. It now counts both. 초점선을 홀수 번 지난 경로의 세기가 0으로 계산되던 것.
- **Limits, written into `engine/lift.js` / 한계:** the lift adds no approximation of its own (the response of M³ × R is
  the 3-D one integrated over the wavenumber along w), so S³×E and H³×E are exact up to the two-term n = 4 kernels of
  `basis.js`; the others are geometric acoustics exactly as far as their 3-D versions are, and wrong on their focal
  lines in the same way. Open space and the point listener only. The part of a direction along w is not heard as a
  direction (as in flat n = 4). A sampled motion carries x, y, z only, so it cannot move a source along w.
  Paths, wavefront and probe light are drawn in x y z (the shadow). The per-geometry hints still end with "n = 3".
- **Files / 파일:** `js/engine/lift.js` (new), `js/engine/basis.js`, `js/engine/geometry.js`, `js/engine/fibered.js`,
  `js/engine/nil.js`, `js/engine/sl2.js`, `js/engine/sol.js`, `js/engine/field.js`, `js/engine/pathengine.js`,
  `js/engine/render.js`, `js/core/scene.js`, `js/core/i18n.js`, `js/ui/axes.js`, `js/ui/app.js`,
  `js/selfcheck/checks.js`, `README.md`
- **Data / 데이터:** new field with a default, `SCENE_VERSION` unchanged: `world.geometry.flatAxes` (0; 0 or 1; ignored
  for flat space). Older files load and sound as before. `axes.curved` in the file says what w means.
- **Checks / 점검:** `python3 tools/selfcheck.py` 92/92 passed at the last run (83/83 before the change and again after the
  basis change alone; five new checks here, the other four came from another session working at the same time). New: turned kernels = −i × plain
  for both n = 4 terms, old file → 3 coordinates; all eight geometries × line at R = 100 km equal flat n = 4 (≤ 1.5e-6
  of the peak); **S³×E against its mode sum** Σ m·sin(mχ)/(2π²R³ sin χ)·i·e^{ik|h|}/(2k), within 0.42 % (four
  placements, 300–1600 Hz, one with Δw = 0); S²×E², H²×E²: (Δz, Δw) = (1.2, 1.6), (2, 0), (0, −2) give the same sound,
  focal lines included; every path's shadow ends above the source and L² = ℓ² + Δw² (seven geometries), exchange of
  source and listener, moving = fixed source (Nil, S³, squashed sphere), projective space × line.
  In the app (port 8138, English and Korean): S³ → checkbox on → w field appears for source and listener, preview
  renders 21 paths, x y w view works, console clean. **Not checked:** the other geometries by ear or by eye in the app;
  Nil×E, SL₂R~×E, Sol×E and the squashed spheres × E against an exact solution (none is known to me — they rest on
  their 3-D checks plus the lift); export to WAV of a lifted scene; binaural translation; the outside and listener's
  views with the flat axis on.
- **Flexatone impact / Flexatone 영향:** T4 (units and axes): w now has a meaning in a curved world when
  `world.geometry.flatAxes = 1`; log line added in `docs/CROSS_PROJECT.md`. Nothing needed in Flexatone now.

## [0.11.0] — 2026-12-10 — Media, wall materials, the head in the medium / 매질, 벽 재질, 매질 속의 머리
- **Added / 추가:** **medium presets** (World → medium): air, fresh water, sea water, helium, SF₆ — speed of sound,
  density and the loss table together; changing any of the numbers reads as "custom". New **density** field.
  **Wall material** (none, air, water, ice, sand bed, concrete, glass, steel) for box shapes with hard walls and for
  polygon walls (shape-wide, or per wall with `m=concrete` in the wall list): the wall's factor becomes
  R = (Z wall − Z medium) / (Z wall + Z medium) × √(1 − absorption), negative when the wall is lighter than the medium;
  the panel shows R and its dB. Polygon preset **pool** (concrete box, the top is a wall of air = the water surface).
  **Translation → head** for the binaural sphere model: "at home in the medium" (as before, the default) or "a human
  head put into the medium" (the model runs with the world's speed of sound).
  매질 사전 설정(공기·민물·바닷물·헬륨·SF₆)과 밀도, 벽 재질(임피던스에서 나오는 반사 계수), 수영장 사전 설정,
  바이노럴 구 모델의 "머리가 놓인 매질" 선택.
- **Changed / 변경:** `makeShape().factor` takes the hard-wall factor (may be negative) and the soft-wall factor apart;
  `prepareWalls(shape, medium)`. Soft walls stay the ideal inverting wall. The listener's view ignores wall materials
  (mirrors do not shrink what they show). Nothing changes for a scene without a material and with the head in air.
- **Limits, written into the file headers / 한계 (파일 머리말에 기록):** R is the head-on value: no change with the angle
  of arrival, no wall thickness, no shear waves, and nothing passes through a wall (a wall of the medium itself reflects
  nothing but still blocks). SF₆ loss is the classical part only — the real gas absorbs more; not checked against data.
  Sea-water loss is Thorp's formula (fitted near 4 °C) used at the 20 °C speed. Under water a real head hears through
  the skull: the sphere model gives the shrunken time difference and shadow, not the loss of sensitivity. A measured
  HRIR set is not rescaled.
- **Files / 파일:** `js/core/media.js` (new), `js/core/scene.js`, `js/core/i18n.js`, `js/engine/world.js`,
  `js/engine/listener.js`, `js/engine/walls.js`, `js/engine/translate.js`, `js/ui/app.js`, `js/ui/inside.js`,
  `js/selfcheck/checks.js`, `README.md`
- **Data / 데이터:** new fields with defaults, `SCENE_VERSION` unchanged: `world.medium.density` (1.204),
  `world.medium.preset` (recomputed from the numbers on load), `world.shape.material` ('none'),
  `world.shape.walls[].material` (null), `translation.head` ('air'). Older files load and sound as before.
- **Checks / 점검:** `python3 tools/selfcheck.py` 83/83 passed. Three new checks: loss tables against hand-worked
  numbers, gas speeds against √(γRT/M), water delay, an older file → air / no material / head in air; R for air and
  concrete seen from water and air, a room whose walls are the medium has the direct sound only, box room = six
  polygons with a material, pool floor +0.693/r and surface −0.9994/r, the pool in air has no top; time difference
  between the ears × 343/1481 in water and × 2 at half the speed of sound, unchanged with the head in air.
  Clicked through in the app (a fresh origin, port 8141): water preset, concrete (R = 0.6933, −3.2 dB shown), order 40
  → 88,641 paths in 179 ms, binaural head in the medium, Korean text, pool preset (wall list shows `m=concrete`,
  `m=air`); no console errors. **Not verified:** how any of it sounds (nothing was listened to); the full render and
  export with these settings; moving sources in water; the wall listener with a material; the SF₆ and sea-water
  numbers against measured data. With order 40 carried into the pool the polygon limit (60,000 sequences) cuts the
  tail and says so.
- **Flexatone impact / Flexatone 영향:** T6 (translation to ears) — new `translation.head`; default unchanged. Log line
  added in `docs/CROSS_PROJECT.md`.

## [0.10.0] — 2026-12-10 — Output stage: Flexatone's Loudness Manager / 출력 단계: Flexatone의 라우드니스 매니저
- **Added / 추가:** an output strip under the top bar, the same as Flexatone's Loudness Manager (Output): fader in
  **Amp / dB / Sone Lock** modes (dB taper A linear / B DAW, dB min, smoothing τ 5–10 ms, double-click = 0 dB), Peak /
  RMS meter with peak hold, loudness readout (sone · phon) from an AudioWorklet analyzer, **Bands** view (24 Bark bars,
  excitation, masking threshold, Total Sone history, calibration 0 dBFS = dB SPL), five-band **EQ** with a draggable
  curve over the live spectrum (low cut, low shelf, mid peak with Q on the wheel, high shelf, high cut; double-click =
  reset band) and number boxes, and a **Limiter** (ceiling, gain reduction shown). Every sound — preview, arrow-key
  live preview, "Play the result" — goes fader → EQ → limiter → speakers. Double-click the strip folds it to the title
  and the meter. Bands and EQ open side by side under the strip (at most 36 % of the window height).
  Render → new check "export through the output stage (fader, EQ, limiter: what you hear)": off by default, so the
  exported WAV stays the physical render unless asked; on, the file goes through the same stage offline before the
  optional −1 dBFS normalisation.
  상단 바 아래 출력 스트립 — Flexatone 라우드니스 매니저와 같음: 진폭 / dB / Sone 락 페이더(테이퍼 A/B, 최저 dB, τ),
  피크/RMS 미터, 라우드니스(sone·phon), 대역 뷰, 5밴드 EQ(곡선 드래그), 리미터. 미리듣기·결과 재생 모두 이 단계를 거침.
  스트립 더블클릭 = 접기. 렌더에 "출력 단계를 거쳐 내보내기" 체크(기본 꺼짐: 내보내기는 그대로 물리 렌더).
- **Files / 파일:** `js/dsp/output.js` (new: settings, taper, Loudness Lock, EQ response — from Flexatone `core/state.js`,
  `core/units.js`, `modules/output-stage.js`, `modules/output-eq.js`), `js/dsp/loudness.js` (new: copy of Flexatone
  `modules/loudness-model.js`), `js/ui/outputbus.js` (new: Web Audio graph, worklet, offline pass — from Flexatone
  `audio/output-bus.js`), `js/ui/output.js` (new: the strip — from Flexatone `ui/output-panel.js`, restyled),
  `js/ui/audio.js`, `js/ui/app.js`, `js/core/i18n.js`, `js/selfcheck/checks.js`, `styles.css`
- **Data / 데이터:** none in the scene file. The output settings are a preference of this browser
  (localStorage `microphony.output`, fold state `microphony.output.folded`), like the arrow-key settings.
- **Checks / 점검:** `tools/selfcheck.py` 80/80 (4 new, group `output`: tapers A/B, meter, modes, clamps; analyzer
  1 kHz @ 40 dB SPL = 1.015 sone, +10 dB = ×2.24, Loudness Lock converges; EQ curve = BiquadFilterNode within 1e-6 dB;
  offline pass: neutral stage bit-identical, −6 dB fader ×0.5012, +6 dBFS sine limited at a −1 dBFS ceiling → peak
  −0.99 dBFS — the 2× oversampled clamp lets about 0.01 dB through, so the ceiling is not exact). In the page (own
  server, port 8141, 1440×900, Korean): the strip shows 0 dB / dB / B; Play with Bands and EQ open, limiter on and Sone
  Lock: Sone history spiked after the impulse, lock gain moved to −5.9 dB, limiter showed −0.3 dB; no console errors.
  First layout pushed the monitor off a short window; fixed (panels side by side, height cap, `main` clipped) and
  checked again. Test settings removed afterwards.
  **Not checked:** by ear; the export check in the page (only the offline pass in the self-check); EQ dragging and the
  Amp mode by hand; the English labels on screen; Safari / Firefox; a narrow window (the strip wraps to two lines).
  With the limiter on, the browser compressor's look-ahead (≈ 6 ms in Chrome) delays an exported file and cuts its last
  few ms.
- **Flexatone impact / Flexatone 영향:** T7 shared terms (and T3 / T8 only through the opt-in export) — log line in
  `docs/CROSS_PROJECT.md`; four Flexatone files copied with a note; nothing needed there.

## [0.9.2] — 2026-12-10 — A loaded sound is no longer cut after 3 s / 불러온 음원이 3초에서 끊기지 않게
- **Fixed / 수정:** a loaded audio file was heard for only 3 s: the scene-mode preview kept its default length (3 s),
  and a file of 6 s or less left Listen in "test signal" mode (heard as the test signal, not the file). Loading a file
  now switches to "part of the scene" from the file's start and stretches the preview length to the end of the
  sounding signals (files and synths), up to 30 s; restoring the last session, loading a scene file, adding a synth
  and switching to "part of the scene" do the same. A longer length the user set is kept. The length field now goes
  up to 60 s (was 20). The full length of any scene is still heard through Render.
  / 미리듣기 길이가 기본 3초로 남아 있어 불러온 파일이 3초에서 끊기던 문제. 파일을 넣으면 "장면의 한 구간"으로 바뀌고
  길이가 신호 끝까지(최대 30초) 늘어남. 수동 길이 상한 20 → 60초. 전체 길이는 렌더로.
- **Files / 파일:** `js/ui/app.js`
- **Data / 데이터:** none (the preview length is not part of the scene file)
- **Checks / 점검:** `tools/selfcheck.py` 76/76 passed. Preview cost measured in the page (`previewScene`, empty
  flat room, one source): fixed 3 s 155 ms, 20 s 399 ms, 60 s 876 ms, 120 s 1770 ms; moving 3 s 510 ms, 20 s 1.05 s,
  60 s 3.1 s, 120 s 9.8 s — hence 30 s fitted, 60 s by hand. In the app (port 8137): loading a 45 s stereo WAV into the
  restored session sent one preview request with mode scene, t0 0, length 30; the length field shows 30 (max 60);
  the preview took 1.5 s in that session's world; no console errors; the test file was then undone. Not checked:
  listening by ear, a file dropped from Finder, loading a scene file from disk.
- **Flexatone impact / Flexatone 영향:** none (preview UI only; WAV import format unchanged).

## [0.9.1] — 2026-12-10 — Synth signal heard in the preview / 미리듣기에서 가산 합성이 들리게
- **Fixed / 수정:** an additive synth signal (0.8.0) was heard as an impulse: the Listen panel stayed in "test signal"
  mode, which plays the chosen test signal (impulse) from every source in place of its own signal. Adding a synth now
  switches Listen to "part of the scene" from the synth's start; restoring the last session or loading a scene file
  with a synth or file signal does the same (loading a scene file with file signals used to keep the test mode).
  / 듣기 패널이 "시험 신호" 모드여서 모든 음원이 충격음으로 들리던 문제. 가산 합성을 추가하거나 그것이 든 장면을 열면 "장면의 한 구간"으로 바뀜.
- **Files / 파일:** `js/ui/app.js`
- **Data / 데이터:** none
- **Checks / 점검:** `tools/selfcheck.py` 76/76 passed. In the app (port 8142): after reload the restored session (with
  a synth) is in "part of the scene"; New → "test signal"; Add additive synth → "part of the scene", and the preview
  request sent to the Worker changed from mode test to scene; `previewScene` of a 440 Hz synth in scene mode gives
  1.08 s of sound (the note and its room), not a click. Not checked: listening by ear, loading a scene file from disk.
- **Flexatone impact / Flexatone 영향:** none.

## [0.9.0] — 2026-12-10 — Auto-turn of the 3-D view / 3차원 보기 자동 회전
- **Added / 추가:** two toggles in the monitor's view bar: **Turn** (the camera keeps orbiting round its centre) and
  **Rock** (it swings 25° to each side and back), with a speed in °/s (1–90, default 12; for rock, the speed at the
  middle of the swing). Key **9** cycles off → turn → rock → off. The motion adds to the azimuth, so dragging still
  orbits while it runs; it waits while a drag is held and in the listener's view; in an axis view it switches to
  perspective (as orbiting does); in the behind view it turns round the listener. A viewing aid only, not saved in the
  scene. / 모니터 보기 막대에 "회전"(계속 돌기)·"흔들기"(좌우 25°)와 속도(°/s). 키 9로 순환. 장면에 저장되지 않음.
- **Files / 파일:** `js/ui/viewport.js`, `js/ui/monitor.js`, `js/ui/app.js`, `js/core/i18n.js`, `README.md`
- **Data / 데이터:** none
- **Checks / 점검:** `tools/selfcheck.py` 76/76 passed (no new maths, so no new check). In the app (port 8137, served by
  another session's server): Turn moves the camera continuously; Rock swings and reverses (eye y 1.65 → 1.80 → 1.07);
  key 9 cycles off → turn → rock → off and off stops the motion; Top view (orthographic) + Turn → perspective; Behind
  view keeps turning; no console errors. Not checked: dragging while it turns, the outside / unfolded views, the
  English labels on screen, smoothness on a slow machine.
- **Flexatone impact / Flexatone 영향:** none (UI only; no touch point).

## [0.8.1] — 2026-12-10 — Sources visible in the listener's view / 청자 시점에서 음원이 보이게
- **Fixed / 수정:** In the listener's view a source was drawn but hard to find. Its name was written only beside the image
  of path 0, so in curved worlds (where the one image that exists is not path 0) no source had a name and looked like a
  speck of the floor grid; a far source shrank to 1.5 px; a source behind or beside the listener left no trace. Now the
  nearest image of each source is named (name · distance) and ringed, every image has an outline and at least 4 px, and a
  source with no image on screen gets an arrow at the edge of the view pointing to its nearest image, with its name.
  / 청자 시점에서 이름표가 0번 경로 상에만 붙어 휜 세계에서는 음원에 이름이 없었고, 먼 음원은 1.5 px, 시야 밖 음원은 흔적이
  없었음. 이제 각 음원의 가장 가까운 상에 이름·거리와 고리, 모든 상에 테두리와 최소 4 px, 화면에 상이 없으면 가장자리 화살표.
- **Files / 파일:** `js/ui/inside.js`, `js/selfcheck/checks.js`
- **Data / 데이터:** none
- **Checks / 점검:** `tools/selfcheck.py` 76/76 passed, including a new check (source ahead → drawn and named; behind →
  edge arrow and named; 50 m ahead → drawn; Nil → nearest image named). In the app (κ, τ plane world, source 2.4 m away):
  the source shows with its name and ring; turning the view away shows the edge arrow; no console errors. Not checked by
  eye after moving the bottom arrow 16 px up off the status line (self-checks re-run, 8/8 viewport).
  / 점검 76/76 통과(새 점검 포함). 앱에서 이름표·고리·가장자리 화살표 확인, 콘솔 오류 없음. 아래쪽 화살표 여백 조정 후 화면은 눈으로 다시 보지 않음.
- **Flexatone impact / Flexatone 영향:** none

## [0.8.0] — 2026-12-10 — Additive synth signal / 가산 합성 신호
- **Added / 추가:** **Add additive synth** in the Signals panel: a new built-in signal `synth` that is synthesised, not
  loaded. Controls: timbre (weights 0–1 of sine, tri, saw, square, rich — the five-wave mix copied from Flexatone
  `js/modules/timbre-synth.js` `harmonicAmp`), pitch (Hz), note length, ADSR envelope (A, D, R in seconds inside the
  note, S = sustain level), loop the note (repeats back to back) and total length while looping. The signal's length in
  the panel follows the controls. / 신호 패널의 "가산 합성 추가": 음색(다섯 파형 가중치), 음높이, 음 길이, ADSR, 반복 여부, 반복 시 전체 길이.
- **Honest physics / 정직성:** header of `js/dsp/signals.js`: band-limited (partials up to 63 and below 0.45 × 48 kHz,
  read from an 8192-point cycle table with linear interpolation), fixed pitch (curves and glissandi stay Flexatone's),
  each loop repeat restarts the phase, a loop cut mid-note fades over 5 ms instead of its release, attack and release
  are at least 1 ms. Peak 0.5 like the other built-in signals.
- **Files / 파일:** `js/core/scene.js`, `js/dsp/signals.js`, `js/ui/app.js`, `js/core/i18n.js`, `js/selfcheck/checks.js`
- **Data / 데이터:** new built-in type `builtin: { type: 'synth', params: { frequency, timbre: { sine, tri, saw, sqr, rich },
  note, attack, decay, sustain, release, loop, total } }`; defaults and clamps in `normalizeSynthParams` (A + D + R is
  squeezed into the note in proportion), `duration` = `total` when looping, else `note`. `SCENE_VERSION` unchanged; old
  files load as before. A file with a synth signal opened by an older build fails there (unknown built-in type).
- **Checks / 점검:** `tools/selfcheck.py` 75/75 passed. New checks: a sine equals 0.5 sin(2πft) within 4e-8; square
  partials 2:1 ≈ 0, 3:1 = 1/3; saw 2:1 = 1/2, 3:1 = 1/3; a 5 kHz saw has nothing at 23 kHz (its 5th partial folded);
  ADSR values at 0.05 / 0.15 / 0.5 / 0.9 s; a loop repeats the note sample for sample and fades at the cut; scene
  durations. In the app (port 8142): added a synth (replaces the demo), turned on loop (4.00 s), typed saw 0.8, total
  2.5 s, note 0.5 s → panel shows 2.50 s; full render 2.69 s, peak −7.9 dBFS; no console errors. Not checked: listening
  by ear, the English labels on screen, undo / redo of synth edits, preview in "scene" listen mode.
- **Flexatone impact / Flexatone 영향:** T7 (shared terms) — the five-wave timbre names and `harmonicAmp` are copied
  from Flexatone; logged in `docs/CROSS_PROJECT.md` for information, nothing needed there.

## [0.7.0] — 2026-12-10 — Probe light in every view, aim at source / 모든 시점의 탐사광, 음원 조준
- **Added / 추가:** (1) **Flash in the listener's view:** like the laser there, every point of the flash is seen along
  its paths back to the eye (mirror images in a room, images round a closed world). It is worked out at 40 radii, at
  most 8 ms per frame, and shown at the nearest radius ready. (2) **Aim at source** in the light bar: turns the
  listener and tilts the view so that the laser leaves along the shortest path to the selected source (the line its
  direct sound arrives on), so the laser passes through the source; switches the laser on. One undo step.
  / 청자 시점에서도 퍼지는 빛이 보임(경로마다 상). "음원 조준" 버튼: 레이저가 선택한 음원까지의 가장 짧은 경로로 나가도록
  청자를 돌리고 시선을 기울임.
- **Changed / 변경:** (1) **Unfolded view:** the laser runs straight on through the copies of the cell and the flash
  is a whole sphere, instead of both being folded back into the middle cell. (2) **More than three axes** (x y w etc.):
  laser and flash are drawn; the laser stays in x y z at the listener's w and v, the flash drawn is the section of the
  true (n − 1)-sphere by the shown three axes. The status note now reads "paths and wavefront: x y z only".
  `makeTracer`, `laserPath`, `flashShell` take options (`unfold`, `axes`, `coarse`); the old calls are unchanged.
- **Honest physics / 정직성:** limits written in the headers of `js/ui/light.js` and `js/ui/inside.js` and the
  README: the listener's view shows the flash at one of 40 radii (it can lag behind a fast flash until those are
  worked out); in the listener's view the direct image of the shell is the globe round the eye; aiming uses only the
  x y z part of the path in worlds of more than three axes (a source off in w is not hit).
- **Files / 파일:** `js/ui/light.js`, `js/ui/inside.js`, `js/ui/viewport.js`, `js/ui/monitor.js`, `js/ui/app.js`,
  `js/core/i18n.js`, `js/selfcheck/checks.js`, `README.md`
- **Data / 데이터:** none (the listener's yaw set by aiming is the existing field).
- **Checks / 점검:** `tools/selfcheck.py` 73/73 passed. New check: the laser sent along the aimed direction reaches the
  source after the aimed length in a room, S³, H³ and Nil (miss < 1e-3 of the length), and that length is not longer
  than the distance; in a room it equals the straight distance; the unfolded laser is straight with no cuts; in 4 axes
  the x y w flash section has radius r and keeps z, and the laser keeps w. In the app (port 8138, box room): aim →
  facing 37° = atan2(1.5, 2), the source image sits on the crosshair with the laser through it; undo / redo of the aim;
  listener's view shows the flash's mirror shells; unfolded view draws the straight laser and whole sphere; dimension 4
  with x y w shows laser and flash; no console errors. Not checked: the listener's-view flash in curved worlds (speed
  of the 8 ms budget there), outside view of S³ with the light, the Korean button label on screen, a source with no
  path within 60 m (the button then does nothing and says nothing).
- **Flexatone impact / Flexatone 영향:** none (viewing only; scene file, axes and units unchanged).

## [0.6.0] — 2026-12-10 — Moving with the arrow keys / 방향키로 실시간 이동
- **Added / 추가:** holding an arrow key moves the selected source — or the listener, once it is clicked — at a set speed
  (`js/ui/keymove.js`). ← → ↑ ↓ move across the floor relative to the view (↑ = away from the eye; in the listener's
  view = where it faces; in the outside view = the world's x, y); **⌘ (Ctrl) + ↑ ↓** or Page Up / Down move up and down;
  Shift = a quarter of the speed. In a world with more than three axes the keys act on the three that are shown.
  Not while a number field, list or text box has the focus. One hold = one undo step.
  / 방향키를 누르고 있으면 선택한 음원(청자를 눌러 선택했으면 청자)이 정한 속도로 움직임. ⌘ + ↑ ↓ 또는 Page Up / Down이 위아래.
- **Added / 추가:** a **Settings** section at the bottom of the left panel: speed (m/s, default 1.5) and smoothness = steps
  per second (automatic, 60, 30, 20, 10, 5), with the rate in use and the preview time shown. Every step redraws and
  asks for a new preview; **automatic** takes one step per preview, from the measured time send → answer (smoothed),
  kept between 10 and 60 a second. The distance covered does not depend on the rate. Stored in this browser
  (`localStorage` `microphony.keymove`), not in the scene. / 왼쪽 패널 맨 아래 "설정": 속도와 부드러움(초당 단계 수).
  자동은 미리듣기 한 번에 걸리는 시간을 재어 한 번에 한 단계(초당 10~60). 장면이 아니라 브라우저에 저장.
- **Changed / 변경:** while the keys move something and "play again when a value changes" is on, each new preview takes
  over the sound at the place the playing one had reached (30 ms crossfade) instead of waiting for the keys to be let
  go and starting again; with nothing playing it starts. `ui/audio.js` `play` takes `offset` and `crossfade` for this.
  Mouse drags are as before. / 방향키 이동 중에는 새 미리듣기가 재생 중이던 자리에서 소리를 이어받음 (30 ms 교차 페이드).
- **Honest limits / 한계:** this is a re-rendered still picture of each place, not a moving listener: no Doppler from the
  key motion, and the sound changes once per finished preview. macOS sends no keyup for a key while ⌘ is down, so a key
  held with ⌘ lives on its key-repeat events: a short push, a pause (the system's repeat delay), then steady motion;
  Page Up / Down (fn + ↑ ↓) have no pause. In the front / right views ↑ ↓ move into the screen, which an orthographic
  view does not show. / 각 위치의 정지 렌더를 이어 붙인 것이며 키 이동의 도플러는 없음. ⌘ + ↑ ↓는 첫 누름과 키 반복 사이에 잠깐 멈춤.
- **Files / 파일:** `js/ui/keymove.js` (new), `js/ui/app.js`, `js/ui/viewport.js` (`nudge`), `js/ui/monitor.js`,
  `js/ui/camera.js` (`floorAxes`), `js/ui/audio.js`, `js/core/i18n.js`, `js/selfcheck/checks.js`, `README.md`
- **Data / 데이터:** none (no scene field; a browser preference).
- **Checks / 점검:** `tools/selfcheck.py` 73/73 passed. New check (group `keys`): floor directions against the camera
  frame for 6 views, key → direction, 3 m in 2 s at 60 / 20 / 5 steps/s, the automatic rate. In the app (port 8142,
  `?new`): synthetic key events — → and ↑ in the top view move +x and +y, the default 3-D view moves along the camera's
  right, ⌘ + ↑ without a keyup stops by itself, Page Down lowers, nothing moves while a number field has the focus;
  a 2 s hold moved the listener 2.99 m (1.5 m/s) with the click train playing on through the previews; real key
  presses moved the source, then the clicked listener, and ⌘ + ↑ raised it; Settings section read in Korean and English;
  no console errors. **Not checked:** by ear (the crossfade, levels between previews); a real held ⌘ + ↑ on the keyboard
  (the pause described above is from the code, not measured); smoothness as seen — the test page ran in a hidden pane
  where frames are throttled, and the preview time there (76 ms for the default room) is not a foreground figure;
  heavy scenes; Shift; the inside / outside / 4-D views with keys.
- **Flexatone impact / Flexatone 영향:** none (no touch point: no scene, WAV, axis or time-base change).

## [0.5.0] — 2026-12-10 — Viewport for more than three axes: axis choice, offset rings, pad / 4·5차원 보기: 축 고르기, 고리, 패드
- **Added / 추가:** in a flat world of dimension above 3 the viewport no longer drops w and v silently.
  (1) **Axes** in the camera bar: which three of x y z w v the picture shows (4 choices as chips with w; 10 as a list
  with w and v). The camera, floor grid, corner widget, camera-bar labels and gizmo arrows follow the shown axes, so
  things can be dragged along w or v; a body drag changes only the shown coordinates.
  (2) **Offset mark:** a ring and a number on each source for its offset from the listener along the axes not shown
  (warm +, cool −); the listener's own coordinate there is written next to it.
  (3) **Pad** in the lower right corner of the viewport: sources and listener along the axes not shown (strip for one
  axis, square for two); dots can be selected and dragged. The status line names the shown and the dropped axes.
  / 차원이 3보다 큰 평평한 세계에서: 카메라 줄의 "보는 축"(세 축 고르기, 기즈모·격자·위젯이 그 축을 따름), 보이지 않는
  축 방향으로 청자와 떨어진 정도를 알리는 고리와 숫자, 그 좌표를 보고 끌어 옮기는 모서리 패드.
- **Changed / 변경:** `onMoveSource` / `onMoveListener` take the extra coordinates as a fifth / fourth argument.
  `.cam-bar select` no longer shrinks (this also widens the existing anchor list).
- **Honest physics / 정직성:** the picture is a shadow (coordinates dropped, nothing rotated): said in the header of
  `js/ui/axes.js`, the README and the tooltip. With other axes than x y z the paths, wavefront and probe light are not
  drawn (their data are x y z points); a room is drawn flattened with dashed lines along its endless direction;
  polygon walls and the lens circle are only flattened. Listener's, outside, unfolded and behind views stay in x y z.
- **Files / 파일:** `js/ui/axes.js` (new), `js/ui/viewport.js`, `js/ui/monitor.js`, `js/ui/app.js`, `js/core/i18n.js`,
  `js/selfcheck/checks.js`, `styles.css`, `README.md`
- **Data / 데이터:** none (the axis choice is a viewing aid like the camera; not saved in the scene file).
- **Checks / 점검:** `tools/selfcheck.py` 71/71 passed. New check: C(n, 3) = 1, 4, 10 choices; for all ten views of two
  points in five axes, shown distance and dropped offset add up to the true distance (≤ 1e-12); invalid choices refused;
  curved worlds count 3 axes. In the app (port 8141, own origin): dimension 4 → chips, strip pad; pad drag set
  listener w −0.77 and source w 0.94, ring and "w +1.71" appeared; x y w view → gizmo w arrow moved w 0.94 → 2.64, body
  drag changed x, y only; dimension 5 → list of 10, square pad; Korean UI, x z w view with "y −0.42"; dimension 3 →
  no axis choice, labels x y z; no console errors. Not checked: dragging in the square pad, the listener's gizmo and
  nose in other axes, a moving source's trajectory there, sheared torus / polygon walls / lens in other axes, the
  behind / outside / unfolded views after an axis choice, undo of a pad drag, narrow windows (the status line can run
  under the pad).
- **Flexatone impact / Flexatone 영향:** none (viewing only; scene file, axes and units unchanged).

## [0.4.0] — 2026-12-10 — Blend between geometries / 기하 사이 보간
- **Added / 추가:** a **"blend between two geometries"** checkbox under the geometry choice. Checked, the world becomes
  the (κ, τ) plane and, instead of the κ / τ sliders, shows a start and an end geometry (chosen from the geometry list
  like presets: E³, S³, S²×R, H²×R, Nil, SL₂R~), the radius R, and one **blend** slider t ∈ [0, 1]; κ and τ move in a
  straight line between the two points, with the current κ, τ and "here: …" shown below. It starts at t = 0 on the
  geometry that was chosen. H³ and Sol are off the plane: the checkbox is disabled for them (with a note), and in the
  start / end lists they are shown but disabled. Unchecking leaves the free (κ, τ) mode at the current values.
  / 기하 선택 아래 "두 기하 사이 보간" 체크박스: 켜면 (κ, τ) 평면이 되고 κ·τ 슬라이더 대신 시작·끝 기하(여섯 기하 중
  선택), 반지름, 보간 슬라이더 하나가 나타남. H³·Sol에서는 체크박스 비활성, 목록에서도 비활성.
- **Data / 데이터:** new field `world.geometry.blend = { on, from, to, t }` (default off, euclid → nil, 0.5); `normalizeScene`
  clamps it, turns it off unless the type is `fibered`, refuses H³ / Sol as ends, and when on recomputes `kappa` and `tau`
  from it (`blendPoint`, `blendKappaTau`, `BLEND_GEOMETRIES` in `core/scene.js`). The engine still reads only κ and τ.
  Older files load unchanged; `SCENE_VERSION` stays 1.
  Points at radius R: E³ (0, 0); S³ (4/R², 1/R); S²×R (1/R², 0); H²×R (−1/R², 0); Nil (0, 1/2R); SL₂R~ (−1/R², 1/2R).
  κ is clamped to ±4, so the S³ end is exact only for R ≥ 1 m (said in the hint).
- **Honest physics / 정직성:** the hint says that S²×R is reached only at the end itself (with κ > 0 the fibre collapses as
  τ → 0), and that S³ in a blend uses the plane's coordinates (surface + fibre), not the distance-from-origin chart of S³
  on its own, so the same numbers are other points (found by the self-check: the native S³ differs by 1.2 × the peak).
- **Files / 파일:** `js/core/scene.js`, `js/ui/app.js`, `js/core/i18n.js`, `js/selfcheck/checks.js`
- **Checks / 점검:** `tools/selfcheck.py` 70/70 passed. New check: both ends of a blend equal the named geometry (E³,
  S²×R, H²×R, SL₂R~ ≤ 2e-16, Nil 3.5e-6 of the peak; S³ against κ = 4τ² of the plane, 0), the midpoint is the midpoint of
  (κ, τ), H³ / Sol refused. In the app (Korean UI): Nil → checkbox → start Nil, end SL₂R~, t = 0.5 → "SL₂R~, 14.1 m";
  end S³ → squashed sphere, t = 1 → "round S³, 10 m"; uncheck → κ / τ sliders back; checkbox disabled on H³ and Sol,
  enabled on S³; no console errors. Not checked: English layout, undo / redo across the checkbox, listening by ear.
- **Flexatone impact / Flexatone 영향:** none (new scene field for the world geometry only; no touch point reads it).

## [0.3.0] — 2026-12-10 — Camera by numbers / 카메라 위치 조절
- **Added / 추가:** a camera bar above the probe-light bar in the monitor: the eye's x, y, z (the camera keeps looking at
  its orbit centre); the distance from an anchor — orbit centre, listener or selected source — as a number and with −/+
  buttons (a round step about a tenth of the distance; the anchor becomes the centre of the view); a **Default** button
  (framed on everything, or the default spot in the behind view). The numbers follow orbit, pan and wheel.
  / 모니터에 카메라 줄 추가: 눈의 x·y·z, 기준점(궤도 중심·청자·선택한 음원)으로부터의 거리 입력과 −/+ 버튼, 기본값 버튼.
- **Changed / 변경:** choosing a source as the anchor in the behind view leaves that view, as the axis views do.
  The viewport's `draw()` now calls an `onCamera` callback after drawing. / 청자 뒤 보기에서 음원 기준을 쓰면 그 보기를 벗어남.
- **Files / 파일:** `js/ui/viewport.js`, `js/ui/monitor.js`, `js/ui/app.js`, `js/core/i18n.js`
- **Data / 데이터:** none (the camera is not saved in the scene file).
- **Checks / 점검:** `tools/selfcheck.py` 69/69 passed. In the app (Korean UI): set the eye to (10, −10, 5) and read it
  back; anchor listener: −, +, +, typed 4 m; anchor source: typed 3 m; Default restored the start position; behind view:
  eye z typed, then source anchor + left the behind view; wheel zoom updated the numbers; no console errors.
  Not checked: the outside (4) and unfolded (6) views with the bar, English layout, a narrow window.
  The earlier request to check the probe light ("청자에게 쏘는 빛") was interrupted and is **not** done.
- **Flexatone impact / Flexatone 영향:** none (UI only, no touch point).

## [0.2.2] — 2026-12-10 — Git rule: commit and push only when told / 커밋·푸시는 지시가 있을 때만
- **Changed / 변경:** `CLAUDE.md` §4 — agents no longer make a local commit after an update; they commit or push only when
  the user says so, each time. Notes that a push to `main` updates the GitHub Pages site
  (https://changjinha.github.io/microphony/). / 업데이트 후 자동 로컬 커밋 규칙을 없애고, 커밋·푸시 모두 지시가 있을 때만.
- **Files / 파일:** `CLAUDE.md`, `CHANGELOG.md`
- **Data / 데이터:** none
- **Checks / 점검:** docs only; self-checks not run (no code changed). Not committed (per the new rule).
- **Flexatone impact / Flexatone 영향:** none.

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
