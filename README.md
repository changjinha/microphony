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

## Envelopes and sliders / 엔벨로프와 슬라이더

- **Envelope box:** the small box after a number field lets that number follow a curve over time (emission time, the
  timeline's clock). Ticked, the field shows the value at the playhead and a strip opens under the row: click to add a
  point, drag to move it, double-click to remove it, or type the points as `time value; time value`. Unticked, the
  curve is kept but the plain value is used. Every number of the scene has one — sources, world, medium, listener, render
  length — except the signals' own parameters (shaping a sound is Flexatone's). Stored in the scene as `envelopes`.
- **How it sounds:** a source's gain, position and motion are exact (gain per sample; position read 200 times per
  second, so Doppler follows). Everything else is the world at emission time: each 50 ms of emitted sound passes through
  the world as it is then (crossfaded blocks that add up to 1); a sound already travelling keeps its world, a moving
  listener is a crossfade of responses (no Doppler from the listener), and changes faster than the blocks are smoothed.
  The preview uses 100 ms blocks and costs more per changing block. "Test" listening hears the scene frozen at the playhead.
  (`js/core/envelope.js`, `js/ui/envelope.js`, `renderScene` in `js/engine/render.js`)
- **Sliders:** double-click a slider to put it back to its default.
- **Switch tracks:** the same box after a choice — geometry, flat axis w, shape, the boundary of each axis, listener
  type, translation (stereo ↔ binaural) — makes a switch track: the choice changes at the times you set and holds until
  the next one (`0 euclid; 60 sphere; 150 nil`). Click the strip to add a switch, drag a mark to move it, double-click to
  remove it; the list sets the value from the chosen mark on. The panels and the viewport show the world at the
  playhead; the timeline marks each switch. A switch is heard as a crossfade one block long; the sound already in flight
  keeps its world. Coordinates are not converted: the same numbers are another point in another geometry (a source can
  jump), and a position a switch puts outside a room's walls stays there (the render says so). Numbers keep their own
  envelopes under every switch. (`SWITCHES` in `js/core/scene.js`, `createSwitchEditor` in `js/ui/envelope.js`)

- 숫자 칸 뒤의 작은 상자 = 엔벨로프: 그 값이 시간(방출 시각)에 따라 곡선을 따름. 켜면 칸은 재생 머리 시각의 값을 보이고 행 아래에
  띠가 열림 (클릭 추가, 끌기 이동, 더블클릭 삭제, 또는 `시각 값; 시각 값`). 신호 자체의 매개변수는 제외 (Flexatone의 몫).
- 음원의 세기·위치·운동은 정확(도플러 포함), 나머지는 "방출 시각의 세계"(50 ms 블록 교차 페이드; 미리듣기는 100 ms).
  테스트 듣기는 재생 머리 시각에 멈춘 장면을 들음. 슬라이더는 더블클릭하면 기본값.
- 전환 트랙: 선택 칸(기하, 평탄한 축 w, 모양, 축 경계, 청자 종류, 번역) 옆 상자로 켜면 정한 시각마다 값이 바뀌고 다음 점까지 유지.
  띠 클릭 = 전환 추가, 표시 끌기 = 이동, 더블클릭 = 삭제, 목록 = 고른 표시부터의 값. 패널·뷰포트는 재생 머리 시각의 세계를 보임.
  전환은 블록 하나 길이의 교차 페이드, 좌표는 변환하지 않음(음원이 건너뛸 수 있고, 벽 밖에 놓이면 알림).

## Layout / 구조

    index.html, styles.css
    js/main.js              entry: the app, or the self-check page with ?selfcheck
    js/core/scene.js        the scene document (versioned JSON), conventions, trajectories
    js/core/i18n.js         UI text, English and Korean
    js/core/media.js        media (speed of sound, density, loss) and wall materials (impedance → reflection)
    js/core/history.js      undo / redo: whole-scene snapshots
    js/dsp/                 FFT and convolution, kernels (fractional delay, dimension, bands), test signals
    js/audio/wav.js         WAV reading and 32-bit float writing
    js/audio/hrir.js        measured HRIR sets: file names → directions, and the compact model (delay + principal components)
    js/engine/basis.js      filter basis: absorption bands × dimension terms (the dimension model is documented here)
    js/engine/world.js      shapes → image sources (free, room, torus)
    js/engine/listener.js   listeners → path providers (point, wall)
    js/engine/geometry.js   curved geometries (S³, H³): geodesics → paths
    js/engine/lift.js       a curved geometry × a flat axis w: four dimensions from the 3-D paths
    js/engine/surfaces.js   surface × surface, the (κ₁, κ₂) plane: S²×S², S²×H², H²×H² and between (four dimensions)
    js/engine/focus.js      near a sphere's focus: the uniform form (Hilb) as sub-paths on half-order kernels
    js/engine/solv.js       the stretch family ds² = dz² + |e^(−zA)·dx|²: H³, Sol, H²×R, Nil; H⁴, Sol⁴, Sol₀⁴, Nil⁴ and between
    js/engine/translate.js  directions → two ears (stereo, binaural sphere model, binaural measured HRIR set)
    js/engine/pathengine.js plays a path list (fixed sources: impulse response; moving: time-varying delay)
    js/engine/render.js     scene → audio; the engine boundary; preview
    js/engine/worker.js     module Worker around render.js
    js/ui/                  panels, monitor (top view + impulse response), playback
    js/ui/transport.js      playing the timeline: the scene in real time, with the full render when there is one
    js/ui/output*.js        output stage (fader, meter, loudness, EQ, limiter) — Flexatone's Loudness Manager; maths in js/dsp/output.js, js/dsp/loudness.js
    js/selfcheck/           checks with known answers, and their runner
    tools/                  serve.py, selfcheck.py (Python standard library only)
    example/                scene files to load (local only, not in the repository: the Islands 11 work —
                            example/islands11*, tools/islands11.py, docs/Islands11*, renders/ — is kept out by .gitignore)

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
S³ and H³ are exact; S²×R and H²×R are geometric acoustics (S²×R is checked against its mode sum, H²×R against the exact
resolvent). Near a focus of a sphere (S²×R, S²×E², S²×H², S²×S²) the arrivals that meet there are replaced by a uniform
form, finite on the focal line and growing with frequency (js/engine/focus.js). Curved geometries are open
space with n = 3; a position is the point at geodesic distance |p| from the origin in the direction p/|p|.
Geometry "stretch family" (js/engine/solv.js): going along z stretches or squeezes each of the other axes at its own
rate, and a shear tilts one into the next. Equal rates are H³, opposite ones Sol, one alone H²×R, shear alone Nil; with
w as a fourth axis H⁴, H³×E, Sol×E, Sol₀⁴, the Sol⁴ family, Nil×E, Nil⁴ — and every setting between is a homogeneous
space too, so the sliders move from one to another without a break. Paths are found by shooting geodesics (geometric
acoustics; checked against the closed forms of H³, H⁴, H²×R and against js/engine/sol.js, nil.js, lift.js; slow).
These are other coordinates than the ones the named entries of the list use for H³, H²×R and Nil.
늘임 가족: z 방향으로 갈수록 나머지 축이 저마다의 비율로 늘어나고 줄어들고 밀림. H³, Sol, H²×R, Nil, 4차원의 H⁴, Sol⁴, Nil⁴와 그 사이.

Geometry "surface × surface" puts (x, y) on one surface and (z, w) on another, each a sphere, a plane or a hyperbolic
plane: S²×S², S²×E², S²×H², E⁴, E²×H², H²×H², n = 4 (js/engine/surfaces.js; geometric acoustics, S²×S² checked against
its mode sum, S²×H², E²×H², H²×H² against the exact resolvent; the error falls as 1/f, under 1 % from about 300 Hz). Its κ₂ = 0 line is the τ = 0 line of the (κ, τ) plane with the flat axis on, so the two planes are
joined along E⁴, S²×E², H²×E²: "blend between two geometries" works on either plane (nine named geometries in four
dimensions), and gets from one to the other by way of those three. 곡면 × 곡면: (x, y)와 (z, w)가 각각 한 곡면 위.
"Flat axis w on top" lays a straight axis w across any curved geometry: the geometry × a line, n = 4 (S³×E, H³×E, S²×E²,
H²×E², Nil×E, SL₂R~×E, Sol×E, and the (κ, τ) plane × E). Each path is a 3-D path tilted along w, L = √(ℓ² + Δw²), with
the flat four-dimensional loss at L times the 3-D path's own factor; S³×E is checked against its mode sum
(js/engine/lift.js). 휜 기하 위에 평탄한 축 w를 얹으면 기하 × 직선, n = 4.
In flat space, shape → "choose each axis" sets the boundary of every axis: hard walls, soft (inverting) walls,
wraps around, wraps mirrored (Klein bottle), open. Formulas and derivations: js/engine/geometry.js, js/engine/world.js.

## Passthrough and pairs / 통과와 음원 쌍

- **Passthrough** (each source, 0 … 1, can be enveloped; `engine/render.js`): the share p of the direct sound that is
  the signal itself, untouched — no delay, no filter, no distance loss, no translation to ears, whatever the listener's
  yaw. Channel 1 goes to the left output, 2 to the right, a mono mix (or any other channel) to both. The rest of the
  direct sound, (1 − p), and every other path (walls, the way round a closed world, extra geodesics) still go through
  the world. The direct sound is the path that arrives first. This is the one place where sound does not pass through
  the world. With an already binaural stereo file placed as a pair on the listener in open flat space, p = 1 plays the
  file exactly; lower p as the pair leaves. Not physics: between 0 and 1 the undelayed file and the direct sound
  delayed by r/c are mixed and can comb, and nothing is matched or compensated (a source on the listener counts as 5 cm
  away, about 26 dB above the 1 m level). A moving source picks its direct path again every 5 ms. The impulse-response
  graph shows the world alone.
- **Pairs** (`pair: { of, offset }` on a source; `core/scene.js` linkPairs): a source that moves with another — at every
  time the other's position plus the offset (its motion and curves too). Signals → stereo → "two points moving
  together" places the channels that way (R follows L). Moving either one moves both; the follower shares the leader's
  passthrough; only its gain and its offset have curves of their own. The offset is a difference of coordinates: in a
  curved geometry the true distance between the two can differ.

- 통과(음원마다 0…1, 엔벨로프 가능): 직접음 가운데 신호 그대로인 몫. 지연·필터·거리 감쇠·귀 번역 없이 채널 1은 왼쪽, 2는
  오른쪽, 모노 합은 양쪽으로. 직접음의 나머지(1 − p)와 다른 모든 경로는 세계를 지남. 세계를 거치지 않는 유일한 길.
  바이노럴 스테레오 파일을 청자 자리에 쌍으로 두고 열린 평탄 공간에서 1이면 파일 그대로. 0과 1 사이는 빗살 필터가 생길 수
  있고 보정하지 않음. 쌍: 따라가는 음원 = 이끄는 음원 + 간격(좌표의 차). 어느 쪽을 옮겨도 함께 움직이고 통과 값을 함께 씀.

## Viewport / 뷰포트

The monitor's upper half is a 3-D viewport in the manner of modelling programs (js/ui/viewport.js, js/ui/camera.js):
drag to orbit, Shift + drag to pan, wheel to zoom; click to select, drag to move level with the floor, gizmo arrows
to move along one axis; keys 7 top, 1 front, 3 right, 5 perspective/orthographic, . frame the selection, Home frame
all, 9 auto-turn (off → turn → rock; also the Turn / Rock buttons, a viewing aid not saved in the scene). It draws scene coordinates as they are: in a curved geometry that is a coordinate chart, not an outside view.

Arrow keys (js/ui/keymove.js) move the selected source or listener while held: ← → ↑ ↓ across the floor relative to
the view, ⌘ / Ctrl + ↑ ↓ (or Page Up / Down) up and down, Shift slower. Speed and steps per second are in Settings at
the bottom of the left panel (a browser preference, not in the scene file); "automatic" takes one step per preview.
방향키로 선택한 음원·청자를 옮김: 바닥면은 ← → ↑ ↓, 위아래는 ⌘ + ↑ ↓. 속도와 초당 단계 수는 왼쪽 패널 맨 아래 "설정".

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

More than three axes (dimension above 3 in a flat world: w, and v above 4; js/ui/axes.js): the picture is a shadow —
three axes are shown as they are and the others are dropped. The "axes" choice in the camera bar picks the three
(x y z, x y w, … — 4 choices with w, 10 with w and v); the camera, the grid, the corner widget and the gizmo arrows
then belong to those axes, so a source can be dragged along w. Along the dropped axes: a ring round a source and a
number give its offset from the listener (warm +, cool −), and the pad in the lower right corner shows every source
and the listener there (a strip for one axis, a square for two) — drag a dot to move it. Limits: only axis-aligned
choices (no rotation into w, no slice, no perspective along w yet); with other axes than x y z the paths and the
wavefront are not drawn (the probe light is: see below), a room is drawn flattened with dashed lines along its endless
direction, and the other views (listener's, outside, unfolded, behind) stay in x y z.

Probe light (the bar under the monitor head, js/ui/light.js): a laser straight ahead of the listener and a flash
spreading in all directions, to get the feel of a space. Speed of each (m/s), the distance over which the light
halves, and looping. It reflects off walls, crosses wrap/flip boundaries and follows geodesics in curved geometries.
It is a viewing aid: not saved with the scene, and it does not affect the sound.
It is drawn in every view: in the listener's view each point of the light is seen along its paths back to the eye
(the flash there is worked out at 40 radii, a little per frame, and shown at the nearest one ready); in the unfolded
view it runs straight on through the copies of the cell; with more than three axes the laser stays in x y z at the
listener's w and v, and the flash drawn is the section of the true (n − 1)-sphere by the three shown axes.
"Aim at source" turns the listener (and tilts the view) so that the laser leaves along the shortest path to the
selected source — the line its direct sound arrives on — so the laser passes through the source. It changes the
listener's facing (one undo step); with more than three axes only the x y z part of that path is used.

Shape "generator list" (E³, S³, H³): the world is the open space folded up by rigid motions that you list
(js/engine/group.js). Presets: 3-torus, half- and quarter-turn spaces, Klein bottle × circle, room; projective,
lens, quaternion and Poincaré dodecahedral spaces. A list that is not discrete is refused.

Timeline (the strip under the viewport, js/ui/timeline.js): the scene in emission time — per source the stretch
its signal sounds and the stretch it moves, the window the preview renders (scene mode), and the playhead. Drag to
move the playhead; a moving source is drawn where it is at that time. In scene mode letting go starts the preview
window there. While a preview plays the playhead follows it.

Playing the timeline (the bar above it, js/ui/transport.js): ▶ Play (Shift + Space) runs the playhead in real time
from where it is to the end of the scene, and the viewport, the panels and the switch tracks follow — sources,
listener and world as they are at each moment, without rendering anything. After "Render the whole scene" the render
plays along and drives the playhead, as long as the scene has not changed since. Dragging the timeline jumps.
So a scene is written as conditions on the timeline, played to watch it, and heard by dropping the audio in and
rendering. 타임라인 위 막대의 ▶ 재생: 장면을 실제 속도로 따라가며 보여 주고, 전체 렌더가 있으면 그 소리와 함께.

Shape "polygon walls" (flat space): walls as a list of flat polygons, mirror images with a visibility test
(js/engine/walls.js). Rooms that are not boxes, free-standing screens. No diffraction.

Sound-speed field (free flat space): speed of sound that changes with position, a steady gradient or a ball of
slower/faster sound; paths are found by ray tracing (js/engine/field.js).

Medium (World → medium, js/core/media.js): air, fresh water, sea water, helium, SF₆, or your own speed of sound,
density and loss per metre. A medium sets arrival times, the loss over distance and — through its impedance
Z = density × speed — what walls send back; it does not change pitch. "Wall material" (box shapes with hard walls,
polygon walls; per wall with `m=concrete` in the wall list) replaces the ideal hard wall by
R = (Z wall − Z medium) / (Z wall + Z medium), with the wall absorption on top: under water concrete returns 69 %,
and the surface (a wall of air) returns −99.9 %. Head-on value only: no change with angle, no wall thickness, nothing
passes through a wall. Polygon preset "pool" is a concrete box whose top is the surface.
Translation → head (binaural sphere model): "at home in the medium" keeps a human head in air whatever the world is
(the default); "a human head put into the medium" uses the world's speed of sound — exact for the rigid sphere, while
a real head under water hears through the skull and has weaker cues still. A measured HRIR set stays as measured.
매질: 공기·민물·바닷물·헬륨·SF₆ 또는 직접 입력. 도착 시각·거리 감쇠·벽 반사를 정하고 음높이는 바꾸지 않음. 벽 재질을 고르면
반사 계수가 임피던스에서 나옴 (수직 입사 값). 번역 → 머리: 매질에 적응한 청자(기본) / 사람 머리를 그 매질에 넣음.

Geometry "Sol": the eighth Thurston geometry, ds² = e^(2z/R)dx² + e^(−2z/R)dy² + dz²; geodesics are found by
shooting (js/engine/sol.js). With it all eight geometries are available.
