# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

bmock: a static, no-build web tool for composing chat-app mockups and exporting them as a PNG screenshot or an MP4/WebM "b-roll" video. Plain HTML/CSS/vanilla JS ES modules — no package.json, bundler, linter, or tests.

## Running

ES modules require HTTP (not `file://`):

```powershell
npx -y serve -l 5173 .
```

(`.claude/launch.json` has this as the `mockup` config.) CDN dependencies, so exports need network: `html2canvas@1.4.1` (fallback only, injected by `loadHtml2Canvas()` if native capture fails) and `mp4-muxer@5` / `webm-muxer@5` (dynamic `import()` in `js/export.js`), plus Google Fonts for per-user name styles (`NAME_FONTS[*].gf` in `js/render.js`, loaded lazily by `ensureFont()` only when a user picks that font). Message-box icons are inline SVG with hard-coded colours (`ICON_COLOR`), not CSS vars, because html2canvas rasterizes SVG standalone.

## Architecture

- `js/state.js` — the single store. State is data: `users[]` (`{id,name,color,avatar,tag}`), `messages[]` (`{id,userId,text,ts,replyTo,reactions,attachment,edited,delayMs,typingMs}`), `settings` (defaults in `DEFAULT_SETTINGS`). **All mutations go through `update(fn)`**, which snapshots for undo/redo, saves to `localStorage` (`bmock:v1`; old `discord-mockup:*`/`discordify:*`/`mockord:*` keys are migrated on load) and notifies subscribers. Uploaded images are downscaled to data URLs (`imageToDataURL`) so they persist. `normalize()` validates anything loaded/imported; `normalizeSettings()` deep-clones `DEFAULT_SETTINGS` (it contains arrays — never spread it shallowly) and migrates old flat sidebar fields. The sidebar lives in `settings.servers`/`activeServerId` and `settings.categories[].channels[]`/`activeChannelId`, edited by the "Sidebar" panel (`renderSidebarEditor` in `main.js`), not by `data-setting` inputs. `settings.view` switches between the server page and the DM page (`renderDmList`, `renderProfile`, `dmUser` in `render.js`); both pages show the same `messages`. Adding a setting = add it to `DEFAULT_SETTINGS` + an element with `data-setting="<key>"` in `index.html`; `main.js` binds it generically and casts numbers based on the default's type.
- `js/markdown.js` — Chat markdown → HTML. Text is HTML-escaped first; code/links/mentions are swapped for `\u0000N\u0000` placeholders so later regexes don't touch them, then restored. Reactions are a string like `"👍 3!, :joy: 1"` (`!` = viewer reacted).
- `js/render.js` — `renderFrame(root, state, opts)` builds the whole chat frame (sidebar/header/messages/input/typing row) as an HTML string. Same function is used for the live preview (`live: true`, hover effects), PNG export, and every video frame (`size`, `count`, `typingUserId`, `phase`). Handles grouping (same user, <7 min, same day, no reply), date dividers, timestamp formats, mention highlight (`settings.viewerId`).
- `js/timeline.js` — `buildTimeline` / `stateAt(t)`: per-message delay + typing duration → what is visible at time t. Live playback (`main.js` `play()`) and video export both read it; don't add separate timing logic.
- `js/export.js` — frames are captured natively by `captureNative()`: the frame is cloned, its images/`url()`s and the Google Fonts CSS are inlined as data URLs, `index.css` is embedded, and the browser paints it as an SVG `<foreignObject>` image, so colours, text, icons and shadows match the preview exactly (html2canvas re-implements CSS and got them wrong). New image sources must stay fetchable (same-origin, `data:` or `blob:`). PNG renders once; video renders frames **offline**: for each frame `stateAt` → cached capture (LRU keyed by visible state) → canvas compositing (cross-fade for new messages) → WebCodecs `VideoEncoder` → muxer; notification sounds are mixed with `OfflineAudioContext` and encoded with `AudioEncoder`. `transparent` frames clear the chat background only when `exportBg` isn't `theme`. Transparent WebM: if WebCodecs can't encode alpha, it pre-renders all states then records in real time via `MediaRecorder` VP8. MP4 is never transparent.
- The inspector is tabbed (`<section data-tab="…">` + `showTab()` in `main.js`; Chat / People / Sidebar / Style / Export). Anything editable in the preview should also have an inspector control. `.seg[data-seg]` segmented buttons and `[data-click]` proxy buttons are wired generically. The preview is scaled with CSS `zoom` (`fitPreview`), which never affects exports.
- Composer: in edit mode every field change is applied immediately via `applyLiveEdit()` (one undo step each); undo/redo go through `doUndo`/`doRedo`, which reload the composer. "Done" just leaves edit mode.
- `main.js` — UI wiring only (editor panel, drag-reorder, composer edit mode, shortcuts in the document `keydown` handler, listed in the `#shortcuts` dialog in `index.html` — keep both in sync). `ui` holds transient state (selected speaker, editing id, pending attachment) that is not persisted.
- Performance: large `data:` images are rendered through `media()` (cached `blob:` URLs); markdown output is cached; undo snapshots share strings via `clone()` and `localStorage` writes are debounced (flushed on `pagehide`). Keep these when adding image fields or heavy render work.
- The floating toolbar over the preview (`#float-tools`) lives outside `#preview`, so it is never exported.
- Preview editing: `renderFrame` emits `data-edit` (double-click → inline `contenteditable`, committed by `applyEditable` in `main.js`), `data-act` (click → `previewAction`) and `data-kind`/`data-id` (drag-reorder via `js/dnd.js`, also used by the Sidebar editor with a `.sb-grip` handle). Add a new editable/clickable element by adding the attribute in `render.js` and a case in those functions. Right-click menus are built per target in the `contextmenu` handler (`messageMenu`, `serverMenu`, …) using `showMenu`/`showEmojiPicker` from `js/menu.js`. GIF attachments are stored unconverted (`attachmentFromFile`) so they animate in the preview; exports capture one frame.
- `#render-stage` is shown only during export, underneath the opaque `#overlay`; html2canvas needs the element laid out on screen.
