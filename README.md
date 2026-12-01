# bmock

Make realistic chat-app mockups in your browser, then export them as **PNG screenshots** or **MP4 / WebM b-roll videos**. Everything runs locally: no sign-up, no build step, and nothing is uploaded.

> bmock is an independent project, not affiliated with or endorsed by any chat platform or its owners.

Website link: https://bmock.vercel.app/

## Features

- **Edit right in the preview.** Double-click text, names, timestamps, servers and channels to edit them. Click avatars or images to replace them. Right-click anything for a context menu, or type in the message box to send a message.
- **Realistic look.** Messages from the same user are grouped, replies, reactions, "(edited)", date dividers and @mention highlights all work. Supports chat markdown (bold, italic, code, spoilers, quotes, links), `:emoji:` shortcodes, jumbo emoji, images and GIFs.
- **Full client layout.** Includes the server rail (with badges and unread markers), categories and channels, the user panel (status, mute, deafen, custom background), the title bar, the channel header and the message box. There's also a DM page with a profile panel.
- **People.** Names, colours, avatars, BOT/APP tags, name fonts, online status, username and banner. Choose which user is "you".
- **Themes.** Dark, light and AMOLED. Width, height and font scale are adjustable.
- **Video b-roll.** Set a delay and typing time per message for a frame-exact timeline. Exports MP4 or WebM at up to 4K, vertical or horizontal, with an optional notification sound. Backgrounds can be the theme colour, a transparent chat area, green screen or a custom colour.
- **Workflow.** Templates (including a blank one), undo/redo, multi-select delete, drag to reorder, autosave, and JSON import/export.

## Run it locally

ES modules need to be served over HTTP; opening the file directly (`file://`) won't work.

```powershell
npx -y serve -l 5173 .
```

Then open <http://localhost:5173>.

Exports need internet the first time, because the video muxers and any Google Fonts for name styles load from a CDN.

## Keyboard shortcuts

Press **?** in the app for the full list.

| Key | Action |
| --- | --- |
| `N` | New message |
| `Ctrl+Enter` | Send message / finish editing |
| `Alt+↑ / ↓` | Switch speaker |
| `[` / `]` | Edit previous / next message |
| `Ctrl+D` / `Del` | Duplicate / delete the message being edited |
| `1`–`5` | Switch inspector tab |
| `D` | Switch Server ↔ DMs |
| `S` / `H` / `B` | Toggle sidebar / header / message box |
| `Space` | Play / stop |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `Ctrl+E` / `Ctrl+Shift+E` | Export PNG / video |
| `Ctrl+S` / `Ctrl+O` | Save / open JSON |

## Hosting

It's a static site, so any static host works. The host must serve it over HTTPS, because video export uses WebCodecs, which needs a secure page.

- **GitHub Pages:** push the repo, then go to Settings → Pages → Deploy from a branch → `main` / root.
- **Netlify / Cloudflare Pages / Vercel:** no build command; the publish directory is the project root.

## Project structure

```
index.html      UI layout (inspector tabs, preview, dialogs)
index.css       editor + chat frame styles
main.js         UI wiring: inspector, preview editing, shortcuts
js/state.js     store, undo/redo, localStorage, templates
js/render.js    builds the chat frame HTML (preview + exports)
js/markdown.js  chat markdown → HTML
js/timeline.js  playback/video timing
js/export.js    PNG + video export (native browser capture)
js/menu.js      context menus, emoji picker
js/dnd.js       drag-to-reorder
images/, sfx/   default avatars and notification sound
```

## Browser support

Use a recent Chrome or Edge for everything, including video export. In other browsers PNG export works, but video export needs WebCodecs (`VideoEncoder`).

## Acceptable use

bmock is for mockups, parody, tutorials and video content. Don't use it to impersonate real people, fabricate evidence, or run scams; you are responsible for what you make with it.

## Privacy

Your mockups are saved only in your browser's `localStorage`. Use **Save as JSON** to back up a project or move it to another device.
