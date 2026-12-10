# Browser support — what is known / 브라우저 지원 — 알려진 것

This file states what was actually checked, not what should work. Update it when a browser or device is tried.
동작해야 하는 것이 아니라 실제로 확인한 것을 적는다. 다른 브라우저·기기에서 열어 보면 갱신.

## Checked / 확인한 것

| Date | Browser | What was checked | By |
|---|---|---|---|
| 2026-12-10 | Google Chrome, headless (macOS) | `python3 tools/selfcheck.py`: 66 / 66 passed (engine maths, WAV, translation; no UI clicks) | automated |
| 2026-12-10 | Google Chrome, headless (macOS), app in an iframe | undo / redo, autosave restore after reload, `?new` (0.2.0) | automated, scratch script |
| before 2026-12-10 | Chromium (Claude desktop Browser pane, macOS) | the app during development | agent sessions (not itemised) |

Not opened in Safari, Firefox, on a phone or a tablet. / Safari, Firefox, 휴대폰·태블릿에서는 열어 보지 않음.

## What the app needs from the browser / 앱이 브라우저에 요구하는 것

| Feature | Used for | Without it |
|---|---|---|
| ES modules, module `Worker` (`new Worker(url, { type: 'module' })`) | the whole app; the engine runs in the Worker | does not start / no rendering |
| Web Audio `AudioContext` (`ui/audio.js`) | playback of the preview and the render | no sound; WAV export still works |
| `structuredClone` | scene copies | does not start |
| IndexedDB (`microphony` / `kv`) | the measured HRIR model; autosave of the scene and its audio (0.2.0) | the HRIR set must be loaded again each visit; autosave falls back to the localStorage copy (scene only) and the page warns before it is left |
| `localStorage` (`microphony.lang`, `microphony.autosave.unload`) | the language; the autosave copy written when the page goes away | language follows the browser; the last 0.8 s of edits before closing may be lost |
| `webkitGetAsEntry`, `input[webkitdirectory]` | dropping or choosing a folder (HRIR sets) | choose the files instead of the folder |
| Canvas 2D, `requestAnimationFrame` | monitor, viewport, timeline | nothing to see |
| Network | nothing: no request to another host | — |

## Known gaps / 알려진 빈 곳

- Touch input was not tried (orbit / drag / gizmo were built with a mouse).
- Accessibility: no screen-reader pass; canvases have no text alternative; contrast not measured.
- Offline use was not tried with the network actually off.
