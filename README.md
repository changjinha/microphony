# Microphony

Design a world that sound passes through, and the one who listens in it.
소리가 지나가는 세계와, 그 세계에서 듣는 존재를 설계하는 브라우저 도구.

    source (signal) → radiation → world → listener → translation
    음원(신호)      → 방사      → 세계  → 청자     → 번역

Phase 1: WAV in → pick a world (free space, box room, 3-torus; dimension n from 1 to 5) and a listener
(point, or the walls themselves) → audition → export a 32-bit float WAV.

Agent rules: [CLAUDE.md](CLAUDE.md) · changes: [CHANGELOG.md](CHANGELOG.md) · link with Flexatone: `docs/CROSS_PROJECT.md` (local file, not in git) · browsers: [docs/BROWSER_SUPPORT.md](docs/BROWSER_SUPPORT.md)

## Run / 실행

No Node, no bundler: plain ES modules and a static server.

    python3 tools/serve.py            # http://127.0.0.1:8137
    python3 tools/selfcheck.py        # self-checks in headless Chrome; exit code 0 = all passed
    python3 tools/selfcheck.py -v     # also print what every check measured
    python3 tools/selfcheck.py --filter torus

The same checks run in the page at `/?selfcheck`.

## Editing, saving, undo / 편집·저장·실행 취소

- **Undo / redo:** ↶ ↷ in the top bar, ⌘Z / ⇧⌘Z (⌘Y). One step per finished change (nothing changed for 0.4 s, no drag
  in progress). Inside a text field ⌘Z is the field's own. The audio of a removed file signal is kept while an undo step
  still needs it. New and Load start a new history. (`js/core/history.js`)
- **Autosave:** the scene and the audio of its file signals are kept in this browser (IndexedDB, a copy in localStorage
  when the page goes away) and come back after a reload or a closed tab. Audio above 512 MB in all is not kept: drop those
  files again. Open `/?new` to start once from the default scene. (`js/ui/autosave.js`, `js/ui/store.js`)
- **Unsaved changes:** `Save •` and `• Microphony` in the tab title mean the scene differs from the last file Save /
  Load / New. New, Load and dropping a scene file ask before throwing such changes away; leaving the page warns only
  when autosave could not keep the work. ⌘S saves, ⌘O loads.

- 실행 취소 / 다시 실행: 상단 ↶ ↷, ⌘Z / ⇧⌘Z. 변경이 멎을 때(0.4초, 끌기 끝) 한 단계. 지운 파일 신호의 소리는 실행 취소에 필요한 동안 유지.
- 자동 저장: 장면과 파일 신호의 소리를 브라우저에 보관하고 새로고침 후 되살림 (소리는 합계 512 MB까지). `/?new`로 한 번 건너뜀.
- 미저장 표시: `저장 •`, 탭 제목의 `•`. 새 장면·불러오기 전에 확인하고, 자동 저장이 실패했을 때만 페이지 이탈을 경고.

## Layout / 구조

    index.html, styles.css
    js/main.js              entry: the app, or the self-check page with ?selfcheck
    js/core/scene.js        the scene document (versioned JSON), conventions, trajectories
    js/core/i18n.js         UI text, English and Korean
    js/core/history.js      undo / redo: whole-scene snapshots
    js/dsp/                 FFT and convolution, kernels (fractional delay, dimension, bands), test signals
    js/audio/wav.js         WAV reading and 32-bit float writing
    js/audio/hrir.js        measured HRIR sets: file names → directions, and the compact model (delay + principal components)
    js/engine/basis.js      filter basis: absorption bands × dimension terms (the dimension model is documented here)
    js/engine/world.js      shapes → image sources (free, room, torus)
    js/engine/listener.js   listeners → path providers (point, wall)
    js/engine/geometry.js   curved geometries (S³, H³): geodesics → paths
    js/engine/translate.js  directions → two ears (stereo, binaural sphere model, binaural measured HRIR set)
    js/engine/pathengine.js plays a path list (fixed sources: impulse response; moving: time-varying delay)
    js/engine/render.js     scene → audio; the engine boundary; preview
    js/engine/worker.js     module Worker around render.js
    js/ui/                  panels, monitor (top view + impulse response), playback
    js/selfcheck/           checks with known answers, and their runner
    tools/                  serve.py, selfcheck.py (Python standard library only)

## Conventions / 규약

- Metres, seconds, degrees, 48 kHz.
- Right-handed axes: x right, y front, z up; the monitor looks down z. Extra dimensions are w and v.
- Yaw 0 faces +y; positive turns to the right (clockwise seen from above).
- Signal start times are emission times. Rendered audio runs on the listener's clock.
- A room or torus occupies [0, size] on each axis and is unbounded along w and v.
- Every path is: delay, one gain per basis kernel, arrival direction. Any world × listener reduces to that list.
- A real-world constant that was exaggerated is recorded in `world.exaggerations` of the scene file.

## Measured HRIR sets / 측정된 HRIR 세트

Translation → "binaural (measured HRIR set)". A set is a folder of stereo WAV files (left ear, right ear), one per
direction, with the direction in the file name: SADIE II (`azi_45,0_ele_-15,0.wav`), MIT KEMAR (`H-10e045a.wav`) or
generic (`az45_el-15.wav`). Drop the folder on the page or choose it in the panel. SOFA files are not read.
The set is reduced to a model once and kept in the browser (IndexedDB); a scene file stores only the set's name.

## Geometries and boundaries / 기하와 경계

World → geometry: flat (E³), 3-sphere (S³), hyperbolic (H³), S²×R, H²×R (z is the flat axis), Nil (js/engine/nil.js), SL₂R~ (js/engine/sl2.js), with a radius of curvature.
S³ and H³ are exact; S²×R and H²×R are geometric acoustics (S²×R is checked against its mode sum). Curved geometries are open
space with n = 3; a position is the point at geodesic distance |p| from the origin in the direction p/|p|.
In flat space, shape → "choose each axis" sets the boundary of every axis: hard walls, soft (inverting) walls,
wraps around, wraps mirrored (Klein bottle), open. Formulas and derivations: js/engine/geometry.js, js/engine/world.js.

## Viewport / 뷰포트

The monitor's upper half is a 3-D viewport in the manner of modelling programs (js/ui/viewport.js, js/ui/camera.js):
drag to orbit, Shift + drag to pan, wheel to zoom; click to select, drag to move level with the floor, gizmo arrows
to move along one axis; keys 7 top, 1 front, 3 right, 5 perspective/orthographic, . frame the selection, Home frame
all. It draws scene coordinates as they are: in a curved geometry that is a coordinate chart, not an outside view.

The 3-torus takes three angles as well as three lengths (shape.angles, degrees between the cell's edges): the six
numbers of a flat 3-torus. 90° each is the box.
Overlays: "Paths" draws each arrival as the geodesic it travelled (curved in curved geometries; they end at the
source), "Wavefront" the points a pulse from the selected source has reached at the time of the cursor on the
impulse-response graph (drag on the graph, double-click to clear, ▶ to let it run). Both use expMap in
js/engine/geometry.js.

Geometry "(κ, τ) plane": base curvature κ and twist τ as free numbers (js/engine/fibered.js). It holds flat space,
S²×R, H²×R, Nil, SL₂R~ and the squashed 3-spheres, with the round S³ on κ = 4τ².

Listener's view (key 0 or the "Listener" button, js/ui/inside.js): what an eye at the listener would see if light
followed the same geodesics as the sound. Each path puts one image on the screen — at its arrival direction, of size
1/√|J|. Drag to turn the head (this sets the listener's yaw), wheel changes the field of view.

Three more views, next to the listener's (buttons after "Listener"; each press toggles):
- Outside (key 4, js/ui/outside.js): the world as a shape in a larger flat space. S³ is the sphere in R⁴ with one
  axis dropped — the floor becomes a true globe, Alt + drag turns the sphere in its fourth direction; H³ the Poincaré
  ball; S²×R nested shells; H²×R a cylinder; a flat world whose x and y wrap, a doughnut. Things are selected there,
  not moved. Worlds without such a shape (Nil, SL₂R~, Sol, the (κ, τ) plane, rooms) stay as they are.
- Unfolded (key 6): a closed flat world as the copies of its cell, with the copies of the sources and the listener.
- Behind (key 2): the camera follows the listener from behind and turns with it; drag orbits around the listener.

Probe light (the bar under the monitor head, js/ui/light.js): a laser straight ahead of the listener and a flash
spreading in all directions, to get the feel of a space. Speed of each (m/s), the distance over which the light
halves, and looping. It reflects off walls, crosses wrap/flip boundaries and follows geodesics in curved geometries.
It is a viewing aid: not saved with the scene, and it does not affect the sound.

Shape "generator list" (E³, S³, H³): the world is the open space folded up by rigid motions that you list
(js/engine/group.js). Presets: 3-torus, half- and quarter-turn spaces, Klein bottle × circle, room; projective,
lens, quaternion and Poincaré dodecahedral spaces. A list that is not discrete is refused.

Timeline (the strip under the viewport, js/ui/timeline.js): the scene in emission time — per source the stretch
its signal sounds and the stretch it moves, the window the preview renders (scene mode), and the playhead. Drag to
move the playhead; a moving source is drawn where it is at that time. In scene mode letting go starts the preview
window there. While a preview plays the playhead follows it.

Shape "polygon walls" (flat space): walls as a list of flat polygons, mirror images with a visibility test
(js/engine/walls.js). Rooms that are not boxes, free-standing screens. No diffraction.

Sound-speed field (free flat space): speed of sound that changes with position, a steady gradient or a ball of
slower/faster sound; paths are found by ray tracing (js/engine/field.js).

Geometry "Sol": the eighth Thurston geometry, ds² = e^(2z/R)dx² + e^(−2z/R)dy² + dz²; geodesics are found by
shooting (js/engine/sol.js). With it all eight geometries are available.
