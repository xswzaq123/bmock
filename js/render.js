// Builds the chat-client frame from state. Used for the live preview, PNG export and video frames.
import { esc, isJumbo, parseMarkdown, parseReactions } from "./markdown.js";

// Display-name font styles (decorative display-name styles). `gf` = Google Fonts family,
// loaded only when some user actually picks that font.
export const NAME_FONTS = {
  "": { label: "Default font", css: "" },
  pixel: { label: "8-bit", css: "'Press Start 2P', monospace", size: 0.75, gf: "Press+Start+2P" },
  bungee: { label: "Bold display", css: "'Bungee', sans-serif", size: 0.9, gf: "Bungee" },
  rounded: { label: "Rounded", css: "'Fredoka', sans-serif", gf: "Fredoka:wght@500" },
  hand: { label: "Handwritten", css: "'Pacifico', cursive", size: 0.95, gf: "Pacifico" },
  future: { label: "Futuristic", css: "'Orbitron', sans-serif", size: 0.9, gf: "Orbitron:wght@600" },
  medieval: { label: "Medieval", css: "'MedievalSharp', serif", gf: "MedievalSharp" },
  spooky: { label: "Spooky", css: "'Creepster', cursive", size: 1.05, gf: "Creepster" },
  mono: { label: "Mono", css: "'Space Mono', monospace", size: 0.9, gf: "Space+Mono:wght@700" },
  serif: { label: "Serif", css: "Georgia, 'Times New Roman', serif" },
};
const loadedFonts = new Set();
function ensureFont(key) {
  const f = NAME_FONTS[key];
  if (!f?.gf || loadedFonts.has(key)) return;
  loadedFonts.add(key);
  const link = Object.assign(document.createElement("link"), {
    rel: "stylesheet",
    href: `https://fonts.googleapis.com/css2?family=${f.gf}&display=swap`,
  });
  document.head.append(link);
}

// Large data: URLs (uploaded images) are swapped for blob: URLs so the HTML we build stays small and
// the browser decodes each image once. The stored state keeps the data: URL.
const blobUrls = new Map();
export function media(src) {
  if (!src || src.length < 4096 || !src.startsWith("data:")) return src;
  let url = blobUrls.get(src);
  if (!url) {
    const comma = src.indexOf(",");
    const meta = src.slice(5, comma);
    const body = src.slice(comma + 1);
    const bin = meta.endsWith(";base64") ? atob(body) : decodeURIComponent(body);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    url = URL.createObjectURL(new Blob([bytes], { type: meta.replace(";base64", "") }));
    blobUrls.set(src, url);
  }
  return url;
}

function nameStyle(u) {
  ensureFont(u.font);
  const f = NAME_FONTS[u.font] || NAME_FONTS[""];
  let st = `color:${safeColor(u.color)}`;
  if (f.css) st += `;font-family:${f.css}`;
  if (f.size) st += `;font-size:${f.size}em`;
  if (u.font === "pixel" || u.font === "bungee") st += ";text-transform:uppercase";
  return st;
}

// Message-box icons. Drawn with explicit colours (not CSS vars) so html2canvas renders them identically.
const ICON_COLOR = { dark: "#b5bac1", light: "#4e5058", amoled: "#b5bac1" };
const svg = (body) =>
  `<svg viewBox="0 0 24 24" width="1.5em" height="1.5em" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const micBody = (c) =>
  `<rect x="8.5" y="2.5" width="7" height="12" rx="3.5" fill="${c}"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5" stroke="${c}" stroke-width="2" fill="none" stroke-linecap="round"/>`;
const headphonesBody = (c) =>
  `<path d="M3.5 15v-3a8.5 8.5 0 0 1 17 0v3" stroke="${c}" stroke-width="2" fill="none"/><rect x="2.5" y="13" width="5" height="8" rx="2" fill="${c}"/><rect x="16.5" y="13" width="5" height="8" rx="2" fill="${c}"/>`;
const SLASH_MASK = (id) =>
  `<defs><mask id="${id}"><rect width="24" height="24" fill="#fff"/><path d="M2.5 2.5l19 19" stroke="#000" stroke-width="5.5"/></mask></defs>`;
const RED_SLASH = `<path d="M3.5 3.5l17 17" stroke="#f23f43" stroke-width="2.2" stroke-linecap="round"/>`;

// Presence states: label, colour and the cut-out shape of the status dot.
export const PRESENCE = {
  online: { label: "Online", color: "#23a55a" },
  idle: { label: "Idle", color: "#f0b232" },
  dnd: { label: "Do Not Disturb", color: "#f23f43" },
  invisible: { label: "Invisible", color: "#80848e" },
  streaming: { label: "Streaming", color: "#593695" },
};
export function statusIcon(p) {
  const key = PRESENCE[p] ? p : "online";
  const c = PRESENCE[key].color;
  const id = `dm-st-${key}`;
  const dot = (cut) =>
    `<svg viewBox="0 0 10 10" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">${
      cut ? `<defs><mask id="${id}"><rect width="10" height="10" fill="#fff"/>${cut}</mask></defs>` : ""
    }<circle cx="5" cy="5" r="5" fill="${c}"${cut ? ` mask="url(#${id})"` : ""}/></svg>`;
  switch (key) {
    case "idle":
      return dot(`<circle cx="2.6" cy="2.6" r="3.6" fill="#000"/>`); // crescent moon
    case "dnd":
      return dot(`<rect x="2" y="3.9" width="6" height="2.2" rx="1.1" fill="#000"/>`); // minus bar
    case "invisible":
      return dot(`<circle cx="5" cy="5" r="2.4" fill="#000"/>`); // hollow ring
    case "streaming":
      return dot(`<path d="M3.8 2.8 7.4 5 3.8 7.2z" fill="#000"/>`); // play triangle
    default:
      return dot("");
  }
}

function icon(name, c) {
  switch (name) {
    case "plus":
      return svg(`<path d="M12 5v14M5 12h14" stroke="${c}" stroke-width="2" stroke-linecap="round" fill="none"/>`);
    case "gift":
      return svg(
        `<path fill="${c}" d="M3 9.5C3 8.7 3.7 8 4.5 8h15c.8 0 1.5.7 1.5 1.5V12H3zM4 13.5h7V21H5.5C4.7 21 4 20.3 4 19.5zM13 13.5h7v6c0 .8-.7 1.5-1.5 1.5H13z"/><path fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" d="M12 8C10 4 6.5 4 6.5 6S9 8 12 8c3 0 5.5 0 5.5-2S14 4 12 8z"/>`,
      );
    case "gif":
      return svg(
        `<defs><mask id="dm-gif"><rect width="24" height="24" fill="#fff"/><text x="12" y="15.2" text-anchor="middle" font-family="Arial, sans-serif" font-size="7" font-weight="900" fill="#000">GIF</text></mask></defs><rect x="2" y="4" width="20" height="16" rx="3.5" fill="${c}" mask="url(#dm-gif)"/>`,
      );
    case "sticker":
      return svg(
        `<defs><mask id="dm-stk"><rect width="24" height="24" fill="#fff"/><circle cx="8.5" cy="9.5" r="1.4" fill="#000"/><circle cx="14.5" cy="9.5" r="1.4" fill="#000"/><path d="M7.5 13.5c1.5 2 4.5 2.3 6.5.8" stroke="#000" stroke-width="1.8" fill="none" stroke-linecap="round"/><path d="M13 22v-4.5c0-2 1.5-3.5 3.5-3.5H22" stroke="#000" stroke-width="2.2" fill="none"/></mask></defs><path fill="${c}" mask="url(#dm-stk)" d="M5 3h14a2 2 0 0 1 2 2v9l-7 7H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/>`,
      );
    case "emoji":
      return svg(
        `<defs><mask id="dm-emo"><rect width="24" height="24" fill="#fff"/><circle cx="9" cy="10" r="1.4" fill="#000"/><circle cx="15" cy="10" r="1.4" fill="#000"/><path d="M8 14.2c2 2.4 6 2.4 8 0" stroke="#000" stroke-width="1.8" fill="none" stroke-linecap="round"/></mask></defs><circle cx="12" cy="12" r="10" fill="${c}" mask="url(#dm-emo)"/>`,
      );
    case "pencil":
      return svg(`<path fill="${c}" d="M15.6 3.6a2 2 0 0 1 2.8 0l2 2a2 2 0 0 1 0 2.8L9 19.8 3.5 21l1.2-5.5zM14.2 5 6.5 12.7l-.7 3.5 3.5-.7L17 7.8z"/>`);
    case "chevron":
      return svg(`<path d="M6 9l6 6 6-6" stroke="${c}" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
    case "hash":
      return svg(`<path d="M10 3L8 21M16 3l-2 18M4 8.5h17M3 15.5h17" stroke="${c}" stroke-width="2" stroke-linecap="round" fill="none"/>`);
    case "speaker":
      return svg(`<path fill="${c}" d="M11 4.5L6.5 8.5H3.5v7h3l4.5 4z"/><path d="M15 9a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11" stroke="${c}" stroke-width="2" fill="none" stroke-linecap="round"/>`);
    case "mic":
      return svg(micBody(c));
    case "headphones":
      return svg(headphonesBody(c));
    // Muted / deafened: the normal icon with a gap cut out and a red slash through it.
    case "mic-off":
      return svg(`${SLASH_MASK("dm-mic-off")}<g mask="url(#dm-mic-off)">${micBody(c)}</g>${RED_SLASH}`);
    case "headphones-off":
      return svg(`${SLASH_MASK("dm-hp-off")}<g mask="url(#dm-hp-off)">${headphonesBody(c)}</g>${RED_SLASH}`);
    case "gear":
      return svg(`<defs><mask id="dm-gear"><rect width="24" height="24" fill="#fff"/><circle cx="12" cy="12" r="3.2" fill="#000"/></mask></defs><g mask="url(#dm-gear)" fill="${c}"><circle cx="12" cy="12" r="7"/><g stroke="${c}" stroke-width="3.6" stroke-linecap="round"><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></g></g>`);
    case "search":
      return svg(`<circle cx="10.5" cy="10.5" r="6.5" stroke="${c}" stroke-width="2.2" fill="none"/><path d="M15.5 15.5 21 21" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>`);
    case "threads":
      return svg(
        `<path d="M6 3 4.8 11M11 3 9.8 11M3 5.5h9M2.6 8.6h9" stroke="${c}" stroke-width="1.8" stroke-linecap="round" fill="none"/><path fill="${c}" d="M13 10h7a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-1v3l-3.5-3H13a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z"/>`,
      );
    case "bell-off":
      return svg(
        `${SLASH_MASK("dm-bell-off")}<path mask="url(#dm-bell-off)" fill="${c}" d="M12 2.5a6.5 6.5 0 0 1 6.5 6.5v4.2l2 3.3v1.5h-17v-1.5l2-3.3V9A6.5 6.5 0 0 1 12 2.5zM9.5 19.5h5a2.5 2.5 0 0 1-5 0z"/><path d="M3.5 3.5l17 17" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>`,
      );
    case "pin":
      return svg(`<path fill="${c}" d="M14.5 2.5 21.5 9.5l-1.6 1.6-1.2-.4-3.9 3.9.5 4.3-1.6 1.6-3.7-3.7-5 5H3.5v-1l5-5-3.7-3.7 1.6-1.6 4.3.5 3.9-3.9-.4-1.2z"/>`);
    case "members":
      return svg(
        `<circle cx="9" cy="8" r="3.6" fill="${c}"/><path fill="${c}" d="M2 20c0-3.9 3.1-6.5 7-6.5s7 2.6 7 6.5z"/><circle cx="16.5" cy="7.5" r="3" fill="${c}"/><path fill="${c}" d="M17.4 12.6c2.9.4 4.6 2.6 4.6 5.4v1.5h-4.3a8.6 8.6 0 0 0-2.5-6z"/>`,
      );
    case "invite":
      return svg(
        `<circle cx="9.5" cy="8" r="4" fill="${c}"/><path fill="${c}" d="M2 20.5c0-4 3.4-6.8 7.5-6.8s7.5 2.8 7.5 6.8z"/><path d="M19 7v8M15 11h8" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>`,
      );
    case "inbox":
      return svg(`<path fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" d="M3.5 13.5 6 4.5h12l2.5 9V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19zM3.5 13.5h5l1 2.5h5l1-2.5h5"/>`);
    case "help":
      return svg(
        `<defs><mask id="dm-help"><rect width="24" height="24" fill="#fff"/><path d="M9.4 9.4a2.7 2.7 0 1 1 3.8 2.4c-.8.4-1.2 1-1.2 1.9v.6" stroke="#000" stroke-width="2.2" fill="none" stroke-linecap="round"/><circle cx="12" cy="17.4" r="1.3" fill="#000"/></mask></defs><circle cx="12" cy="12" r="10" fill="${c}" mask="url(#dm-help)"/>`,
      );
    case "arrow-left":
      return svg(`<path d="M20 12H5M11 5l-7 7 7 7" stroke="${c}" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
    case "arrow-right":
      return svg(`<path d="M4 12h15M13 5l7 7-7 7" stroke="${c}" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
    case "win-min":
      return svg(`<path d="M5 12h14" stroke="${c}" stroke-width="1.5"/>`);
    case "win-max":
      return svg(`<rect x="5.5" y="5.5" width="13" height="13" stroke="${c}" stroke-width="1.5" fill="none"/>`);
    case "win-close":
      return svg(`<path d="M5.5 5.5l13 13M18.5 5.5l-13 13" stroke="${c}" stroke-width="1.5"/>`);
    case "phone":
      return svg(`<path fill="${c}" d="M6.6 2.8 9.4 6c.5.6.5 1.4 0 2l-1.6 1.7a12 12 0 0 0 6.5 6.5L16 14.6c.6-.5 1.4-.5 2 0l3.2 2.8c.6.5.7 1.4.2 2l-1.3 1.6c-.9 1.1-2.4 1.4-3.7.9A19.5 19.5 0 0 1 2.1 7.6c-.5-1.3-.2-2.8.9-3.7l1.6-1.3c.6-.5 1.5-.4 2 .2z"/>`);
    case "video":
      return svg(`<rect x="2" y="6" width="13" height="12" rx="2.5" fill="${c}"/><path fill="${c}" d="M16.5 10.5 22 7v10l-5.5-3.5z"/>`);
    case "profile":
      return svg(
        `<defs><mask id="dm-prof"><rect width="24" height="24" fill="#fff"/><circle cx="12" cy="9.5" r="3.4" fill="#000"/><path d="M5.8 18.6a7 7 0 0 1 12.4 0" fill="#000"/></mask></defs><circle cx="12" cy="12" r="10" fill="${c}" mask="url(#dm-prof)"/>`,
      );
    case "friends":
      return svg(`<circle cx="9" cy="7.5" r="3.5" fill="${c}"/><path fill="${c}" d="M2.5 19.5c0-3.7 2.9-6.3 6.5-6.3s6.5 2.6 6.5 6.3z"/><path d="M16 4.5c3 .3 5 1.9 5.5 4.5M16.5 8c1.3.3 2 1 2.3 2" stroke="${c}" stroke-width="1.8" fill="none" stroke-linecap="round"/>`);
    case "nitro":
      return svg(
        `<defs><mask id="dm-nitro"><rect width="24" height="24" fill="#fff"/><circle cx="13.5" cy="12" r="3.2" fill="#000"/></mask></defs><g mask="url(#dm-nitro)"><circle cx="13.5" cy="12" r="7.5" fill="${c}"/></g><path d="M2 9h4M3 12h3M2 15h4" stroke="${c}" stroke-width="2" stroke-linecap="round"/>`,
      );
    case "shop":
      return svg(`<path fill="${c}" d="M4 4h16l1.5 5a3 3 0 0 1-5 2.2 3 3 0 0 1-4.5 0 3 3 0 0 1-4.5 0A3 3 0 0 1 2.5 9zM4.5 13a4.5 4.5 0 0 0 3.5-.6 4.5 4.5 0 0 0 4 .6 4.5 4.5 0 0 0 4-.6 4.5 4.5 0 0 0 3.5.6V20H4.5z"/>`);
    case "quests":
      return svg(
        `<defs><mask id="dm-quest"><rect width="24" height="24" fill="#fff"/><circle cx="12" cy="12" r="4.5" fill="#000"/></mask></defs><path mask="url(#dm-quest)" fill="${c}" d="M12 2l2.2 2.6 3.4-.4.6 3.4 3 1.6-1.4 3.1 1.4 3.1-3 1.6-.6 3.4-3.4-.4L12 22l-2.2-2.6-3.4.4-.6-3.4-3-1.6 1.4-3.1L2.8 8.7l3-1.6.6-3.4 3.4.4z"/>`,
      );
    case "bmock":
      // bmock chat-bubble logo.
      return svg(
        `<path fill="${c}" d="M4 6.5A3.5 3.5 0 0 1 7.5 3h9A3.5 3.5 0 0 1 20 6.5v7a3.5 3.5 0 0 1-3.5 3.5H11l-4.5 4v-4h0A2.5 2.5 0 0 1 4 14.5z"/><circle cx="8.7" cy="10" r="1.3" fill="${c === "#ffffff" ? "#5865f2" : "#ffffff"}"/><circle cx="12" cy="10" r="1.3" fill="${c === "#ffffff" ? "#5865f2" : "#ffffff"}"/><circle cx="15.3" cy="10" r="1.3" fill="${c === "#ffffff" ? "#5865f2" : "#ffffff"}"/>`,
      );
    case "bubble":
      return svg(`<path fill="${c}" d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/>`);
    case "apps":
      return svg(
        `<g fill="${c}"><circle cx="7" cy="7" r="3.6"/><path d="M17 3l4.2 7.2h-8.4z"/><rect x="3.4" y="13.4" width="7.2" height="7.2" rx="1.6"/><path d="M17 12.6l1.3 3.1 3.1 1.3-3.1 1.3-1.3 3.1-1.3-3.1-3.1-1.3 3.1-1.3z"/></g>`,
      );
  }
  return "";
}

const GROUP_WINDOW_MS = 7 * 60 * 1000;
const UNKNOWN_USER = { id: "", name: "Deleted User", color: "#ffffff", avatar: "", tag: "" };

const parseTs = (ts) => {
  const d = new Date(ts);
  return isNaN(d) ? null : d;
};
const sameDay = (a, b) => a.toDateString() === b.toDateString();
const safeColor = (c) => (/^#[0-9a-f]{3,8}$/i.test(c) ? c : "inherit");

function fmtTime(d, clock) {
  return d.toLocaleTimeString("en-US", {
    hour: clock === "24h" ? "2-digit" : "numeric",
    minute: "2-digit",
    hour12: clock !== "24h",
  });
}

function fmtFull(d, s) {
  const t = fmtTime(d, s.clock);
  if (s.tsStyle === "time") return t;
  if (s.tsStyle === "relative") {
    const now = new Date();
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    if (sameDay(d, now)) return t;
    if (sameDay(d, yest)) return `Yesterday at ${t}`;
  }
  return `${d.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" })} ${t}`;
}

// Name of the selected text channel (falls back to the first text channel).
export function activeChannelName(s) {
  const cats = s.categories || [];
  for (const c of cats) for (const ch of c.channels) if (ch.id === s.activeChannelId) return ch.name;
  return cats.find((c) => c.type === "text" && c.channels.length)?.channels[0].name ?? "general";
}
export function activeChannelId(s) {
  const cats = s.categories || [];
  for (const c of cats) for (const ch of c.channels) if (ch.id === s.activeChannelId) return ch.id;
  return cats.find((c) => c.type === "text" && c.channels.length)?.channels[0].id ?? "";
}
export const activeServer = (s) => (s.servers || []).find((sv) => sv.id === s.activeServerId) || s.servers?.[0] || { name: "Server", icon: "" };

function renderReply(target, umap) {
  if (!target) return `<div class="reply"><span class="reply-text"><i>Original message was deleted</i></span></div>`;
  const u = umap.get(target.userId) || UNKNOWN_USER;
  const snippet = target.text.replace(/\s+/g, " ").trim() || "Click to see attachment";
  return `<div class="reply"><img class="reply-av" src="${esc(media(u.avatar))}" alt=""><span class="reply-name" style="${nameStyle(u)}">@${esc(u.name)}</span><span class="reply-text">${esc(snippet)}</span></div>`;
}

const mdCache = new Map();
function cachedMarkdown(text, ctx) {
  const key = `${text}\u0001${ctx.viewerName ?? ""}\u0001${ctx.names.join("\u0002")}`;
  let hit = mdCache.get(key);
  if (!hit) {
    hit = parseMarkdown(text, ctx);
    if (mdCache.size > 600) mdCache.clear();
    mdCache.set(key, hit);
  }
  return hit;
}

function renderMessages(state, count, animateIndex) {
  const { users, messages, settings: s } = state;
  const umap = new Map(users.map((u) => [u.id, u]));
  const byId = new Map(messages.map((m) => [m.id, m]));
  const viewer = umap.get(s.viewerId) || users[0];
  const ctx = { names: users.map((u) => u.name), viewerName: viewer?.name };

  let html = "";
  let prev = null;
  for (let i = 0; i < count; i++) {
    const m = messages[i];
    const u = umap.get(m.userId) || UNKNOWN_USER;
    const d = parseTs(m.ts);
    const pd = prev && parseTs(prev.ts);

    if (i > 0 && d && pd && !sameDay(d, pd)) {
      html += `<div class="divider"><span>${esc(d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }))}</span></div>`;
    }

    const grouped =
      prev &&
      prev.userId === m.userId &&
      !m.replyTo &&
      d &&
      pd &&
      sameDay(d, pd) &&
      d - pd >= 0 &&
      d - pd < GROUP_WINDOW_MS;

    const { html: body, mentionsViewer } = cachedMarkdown(m.text, ctx);
    const jumbo = isJumbo(m.text);
    const cls = ["msg", grouped ? "grouped" : "head"];
    if (mentionsViewer) cls.push("mentioned");
    if (m.replyTo) cls.push("has-reply");
    if (i === animateIndex) cls.push("anim-in");

    let h = `<div class="${cls.join(" ")}" data-id="${esc(m.id)}">`;
    if (m.replyTo) h += renderReply(byId.get(m.replyTo), umap);
    if (grouped) {
      h += `<span class="hover-ts"><span data-ts="${esc(m.id)}">${d ? esc(fmtTime(d, s.clock)) : ""}</span></span>`;
    } else {
      const tag = u.tag ? `<span class="bot-tag">${u.tag === "BOT" ? "✓ " : ""}${esc(u.tag)}</span>` : "";
      h += `<img class="avatar" src="${esc(media(u.avatar))}" alt="" data-avatar="${esc(u.id)}">`;
      h += `<div class="meta"><span class="name" style="${nameStyle(u)}" data-edit="user-name" data-id="${esc(u.id)}">${esc(u.name)}</span>${tag}<span class="ts" data-ts="${esc(m.id)}">${d ? esc(fmtFull(d, s)) : esc(m.ts)}</span></div>`;
    }
    if (m.text.trim() || m.edited) {
      h += `<div class="content${jumbo ? " jumbo" : ""}" data-edit="msg-text" data-id="${esc(m.id)}">${body}${m.edited ? '<span class="edited">(edited)</span>' : ""}</div>`;
    }
    if (m.attachment) h += `<div class="attach"><img src="${esc(media(m.attachment))}" alt="" data-attach="${esc(m.id)}"></div>`;
    const reactions = parseReactions(m.reactions);
    if (reactions.length) {
      h += `<div class="reactions">${reactions
        .map(
          (r, ri) =>
            `<span class="reaction${r.me ? " me" : ""}" data-act="react" data-id="${esc(m.id)}" data-i="${ri}"><span class="e">${esc(r.emoji)}</span><span class="n">${r.count}</span></span>`,
        )
        .join("")}<span class="reaction add" data-act="react-add" data-id="${esc(m.id)}">${icon("emoji", ICON_COLOR[s.theme] || ICON_COLOR.dark)}</span></div>`;
    }
    html += h + "</div>";
    prev = m;
  }
  return html;
}

function renderTyping(state, typingUserId, phase) {
  const u = state.users.find((x) => x.id === typingUserId);
  if (!u) return `<div class="typing"></div>`;
  const p = phase == null ? "" : ` p${phase}`;
  return `<div class="typing"><span class="dots${p}"><i></i><i></i><i></i></span><span><b>${esc(u.name)}</b> is typing…</span></div>`;
}

// Server rail + channel list, with the user panel floating across both at the bottom.
function renderSidebar(state, live) {
  const drag = live ? ' draggable="true"' : "";
  const s = state.settings;
  const c = ICON_COLOR[s.theme] || ICON_COLOR.dark;
  // Servers without an image show the first character of each word for servers without an image ("Awesome Server Room" -> "ASR").
  const initial = (name) => {
    const words = String(name).trim().split(/\s+/).filter(Boolean);
    const acr = words.map((w) => [...w][0]).join("").slice(0, 5) || "?";
    return `<span class="acr acr-${Math.min([...acr].length, 5)}">${esc(acr)}</span>`;
  };
  const server = activeServer(s);
  const dm = s.view === "dm";
  const activeName = activeChannelName(s);
  const rail = `<div class="rail">
    <div class="rail-item home-item${dm ? " active" : ""}" data-act="home" title="Direct Messages">${dm ? '<span class="rail-pill"></span>' : ""}<div class="rail-icon home${s.homeIcon ? " custom" : ""}">${
      s.homeIcon
        ? `<img src="${esc(media(s.homeIcon))}" alt="">`
        : icon("bmock", dm || s.theme !== "light" ? "#ffffff" : "#4e5058").replace('viewBox="0 0 24 24"', 'viewBox="2.2 2.2 19.6 19.6"')
    }</div></div>
    <div class="rail-sep"></div>
    ${(s.servers || [])
      .map((sv) => {
        const on = !dm && sv.id === server.id;
        const face = sv.icon
          ? `<img class="rail-icon" src="${esc(media(sv.icon))}" alt="">`
          : `<div class="rail-icon server-icon">${initial(sv.name)}</div>`;
        const pill = on ? '<span class="rail-pill"></span>' : sv.unread ? '<span class="rail-pill unread"></span>' : "";
        const badge = sv.badge ? `<span class="rail-badge">${sv.badge > 999 ? "999+" : sv.badge}</span>` : "";
        return `<div class="rail-item${on ? " active" : ""}${sv.icon ? " has-img" : ""}" data-kind="server" data-id="${esc(sv.id)}" data-act="server-activate" title="${esc(sv.name)}"${drag}>${pill}<div class="rail-face">${face}${badge}</div></div>`;
      })
      .join("")}
    <div class="rail-icon add" data-act="server-add" title="Add a server">+</div>
  </div>`;

  const cats = (s.categories || [])
    .map((cat) => {
      const head = `<div class="ch-cat" data-kind="cat" data-id="${esc(cat.id)}"${drag}><span data-edit="cat-name" data-id="${esc(cat.id)}">${esc(cat.name)}</span>${icon("chevron", "#949ba4")}<span class="cat-add" data-act="ch-add" data-id="${esc(cat.id)}" title="Add channel">${icon("plus", "#949ba4")}</span></div>`;
      const rows = cat.channels
        .map((ch) => {
          const on = cat.type === "text" && ch.id === s.activeChannelId;
          const glyph = cat.type === "voice" ? icon("speaker", "#80848e") : icon("hash", on ? "#f2f3f5" : "#80848e");
          const act = cat.type === "text" ? ' data-act="ch-activate"' : "";
          const tools = on ? `<span class="ch-tools">${icon("invite", "#dbdee1")}${icon("gear", "#dbdee1")}</span>` : "";
          return `<div class="ch${on ? " active" : ""}" data-kind="ch" data-id="${esc(ch.id)}"${act}${drag}>${glyph}<span class="ch-name" data-edit="ch-name" data-id="${esc(ch.id)}">${esc(ch.name)}</span>${tools}</div>`;
        })
        .join("");
      return head + rows;
    })
    .join("");

  const viewer = state.users.find((u) => u.id === s.viewerId) || state.users[0];
  const bg = s.panelBg ? ` has-bg" style="background-image:linear-gradient(90deg, rgba(0,0,0,.55), rgba(0,0,0,.1)), url('${esc(media(s.panelBg))}')` : "";
  const muted = s.micMuted || s.deafened; // deafening also mutes
  const small = (n, act, title) => `<span class="up-btn" data-act="${act}" title="${title}">${icon(n, c)}${icon("chevron", c)}</span>`;
  const presence = PRESENCE[s.presence] || PRESENCE.online;
  const panel = viewer
    ? `<div class="user-panel${bg}">
        ${live ? `<span class="up-edit" data-act="panel-bg" title="Change panel background">${icon("pencil", "#ffffff")}</span>` : ""}
        <div class="up-avatar" data-act="panel-presence" data-id="${esc(viewer.id)}" data-avatar="${esc(viewer.id)}" title="Set status"><img src="${esc(media(viewer.avatar))}" alt=""><span class="status">${statusIcon(s.presence)}</span></div>
        <div class="up-names"><div class="up-name" data-edit="user-name" data-id="${esc(viewer.id)}">${esc(viewer.name)}</div><div class="up-status" data-edit="panel-status">${esc(s.panelStatus || presence.label)}</div></div>
        <div class="up-icons">${small(muted ? "mic-off" : "mic", "toggle-mute", muted ? "Unmute" : "Mute")}${small(s.deafened ? "headphones-off" : "headphones", "toggle-deafen", s.deafened ? "Undeafen" : "Deafen")}<span class="up-btn">${icon("gear", c)}</span></div>
      </div>`
    : "";

  const content = dm
    ? renderDmList(state, c)
    : `<div class="server"><span class="server-title"><span data-edit="server-name" data-id="${esc(server.id)}">${esc(server.name)}</span>${icon("chevron", c)}</span>${icon("invite", c)}</div>
    <div class="channels">${cats}</div>`;
  return `<div class="left">${rail}<div class="sidebar">${content}</div>${panel}</div>`;
}

// The user whose DM is open (falls back to the first user who isn't the main user).
export function dmUser(state) {
  const s = state.settings;
  const main = state.users.find((u) => u.id === s.viewerId) || state.users[0];
  return state.users.find((u) => u.id === s.dmUserId && u.id !== main?.id) || state.users.find((u) => u.id !== main?.id) || main;
}

// Avatar with a presence dot cut into its corner.
const avatarWithStatus = (u, cls) =>
  `<span class="${cls}"><img src="${esc(media(u.avatar))}" alt=""><span class="status">${statusIcon(u.presence)}</span></span>`;

// Left column on the DM page: search button, Friends/Nitro/Shop/Quests, then the DM list.
function renderDmList(state, c) {
  const s = state.settings;
  const main = state.users.find((u) => u.id === s.viewerId) || state.users[0];
  const open = dmUser(state);
  const nav = [
    ["friends", "Friends"],
    ["nitro", "Nitro"],
    ["shop", "Shop", '<span class="dm-new">NEW</span>'],
    ["quests", "Quests"],
  ]
    .map(([ic, label, extra = ""]) => `<div class="dm-nav">${icon(ic, c)}<span>${label}</span>${extra}</div>`)
    .join("");
  const people = state.users
    .filter((u) => u.id !== main?.id)
    .map(
      (u) =>
        `<div class="dm-item${u.id === open?.id ? " active" : ""}" data-act="dm-open" data-id="${esc(u.id)}">${avatarWithStatus(u, "dm-av")}<span class="dm-name" style="${u.id === open?.id ? "" : ""}">${esc(u.name)}</span></div>`,
    )
    .join("");
  return `<div class="dm-top"><div class="dm-search">Find or start a conversation</div></div>
    <div class="channels dm-list">${nav}<div class="dm-sep"></div>
      <div class="ch-cat dm-cat"><span>Direct Messages</span><span class="cat-add">${icon("plus", "#949ba4")}</span></div>
      ${people}
    </div>`;
}

// Right-hand profile card shown next to a DM (banner, avatar, name, handle, member since).
function renderProfile(state, u, live) {
  const banner = u.banner
    ? `background-image:url('${esc(media(u.banner))}');background-size:cover;background-position:center`
    : `background:${/^#[0-9a-f]{3,8}$/i.test(u.color) && u.color.toLowerCase() !== "#ffffff" ? u.color : "#5865f2"}`;
  return `<aside class="profile">
    <div class="pf-card">
      <div class="pf-banner" data-banner="${esc(u.id)}" style="${banner}"></div>
      <div class="pf-avatar" data-avatar="${esc(u.id)}"><img src="${esc(media(u.avatar))}" alt=""><span class="status">${statusIcon(u.presence)}</span></div>
      <div class="pf-body">
        <div class="pf-name" data-edit="user-name" data-id="${esc(u.id)}" style="${nameStyle(u)};color:var(--header)">${esc(u.name)}</div>
        <div class="pf-handle" data-edit="user-handle" data-id="${esc(u.id)}">${esc(u.handle || "")}</div>
        <div class="pf-section"><div class="pf-h">Member Since</div><div data-edit="user-since" data-id="${esc(u.id)}">${esc(u.memberSince || "")}</div></div>
      </div>
      <div class="pf-btn">View Full Profile</div>
    </div>
  </aside>`;
}

// "Replying to …" / pending-image strip shown above the live preview's message box.
function renderBoxBar(state, box) {
  if (!box || (!box.replyTo && !box.attach)) return "";
  let h = '<div class="box-bar">';
  if (box.replyTo) {
    const m = state.messages.find((x) => x.id === box.replyTo);
    const u = m && state.users.find((x) => x.id === m.userId);
    h += `<span>Replying to <b style="${u ? nameStyle(u) : ""}">${esc(u?.name ?? "message")}</b></span><span class="box-x" data-act="box-cancel-reply" title="Cancel reply">✕</span>`;
  }
  if (box.attach) {
    h += `<span class="box-thumb"><img src="${esc(media(box.attach))}" alt=""><span class="box-x" data-act="box-cancel-attach" title="Remove image">✕</span></span>`;
  }
  return h + "</div>";
}

/** Natural frame width in CSS px (chat column + optional sidebar). */
export const PROFILE_WIDTH = 340; // DM profile panel (21.25em at 16px)
export const showsProfile = (s) => s.view === "dm" && s.showSidebar && s.showProfile;
export function frameWidth(s) {
  // 72px server rail + 300px channel list; the DM profile panel is added on top so the chat keeps its width.
  return s.width + (s.showSidebar ? 372 * s.fontScale : 0) + (showsProfile(s) ? PROFILE_WIDTH * s.fontScale : 0);
}

/**
 * @param {HTMLElement} root
 * @param {object} state
 * @param {{count?: number, typingUserId?: string|null, phase?: number, live?: boolean,
 *          transparent?: boolean, size?: {w:number,h:number}, animateIndex?: number}} opts
 */
export function renderFrame(root, state, opts = {}) {
  const s = state.settings;
  const count = Math.min(opts.count ?? state.messages.length, state.messages.length);
  const cls = ["mock-frame", `theme-${s.theme}`];
  if (opts.live) cls.push("live");
  if (opts.transparent) cls.push("bg-transparent");
  root.className = cls.join(" ");
  root.style.setProperty("--fs", s.fontScale);
  root.style.width = `${opts.size ? opts.size.w : frameWidth(s)}px`;
  const h = opts.size ? opts.size.h : s.height > 0 ? s.height : 0;
  root.style.height = h ? `${h}px` : "";
  root.classList.toggle("fixed", !!h);

  const channel = activeChannelName(s);
  const sidebar = s.showSidebar ? renderSidebar(state, opts.live) : "";
  const iconColor = ICON_COLOR[s.theme] || ICON_COLOR.dark;
  const server = activeServer(s);
  const dmView = s.view === "dm" && s.showSidebar;
  const dmU = dmView ? dmUser(state) : null;
  const placeholder = dmU ? `Message @${dmU.name}` : `Message #${channel}`;
  const header = !s.showHeader
    ? ""
    : dmU
      ? `<div class="header dm-header">${avatarWithStatus(dmU, "hdr-av")}<span class="hdr-name" data-edit="user-name" data-id="${esc(dmU.id)}">${esc(dmU.name)}</span>
        <span class="hdr-tools">${icon("phone", iconColor)}${icon("video", iconColor)}${icon("pin", iconColor)}${icon("invite", iconColor)}<span class="hdr-btn${s.showProfile ? " on" : ""}" data-act="toggle-profile" title="Show user profile">${icon("profile", s.showProfile ? "#f2f3f5" : iconColor)}</span>
        <span class="hdr-search"><span>Search</span>${icon("search", iconColor)}</span></span></div>`
      : `<div class="header"><span class="hash">${icon("hash", "#80848e")}</span><span class="hdr-name" data-edit="ch-name" data-id="${esc(activeChannelId(s))}">${esc(channel)}</span>
        <span class="hdr-tools">${["threads", "bell-off", "pin", "members"].map((n) => icon(n, iconColor)).join("")}
        <span class="hdr-search"><span>Search ${esc(server.name)}</span>${icon("search", iconColor)}</span></span></div>`;
  // Desktop-app window chrome across the top (back/forward, server name, inbox/help, window buttons).
  const titleBar = s.showTitleBar
    ? `<div class="titlebar"><span class="tb-nav">${icon("arrow-left", iconColor)}${icon("arrow-right", "#5c5e66")}</span>
        <span class="tb-title">${
          dmView ? `${s.homeIcon ? `<img src="${esc(media(s.homeIcon))}" alt="">` : icon("bmock", iconColor)}Direct Messages` : `${server.icon ? `<img src="${esc(media(server.icon))}" alt="">` : ""}${esc(server.name)}`
        }</span>
        <span class="tb-right">${icon("inbox", iconColor)}${icon("help", iconColor)}<span class="tb-win">${icon("win-min", iconColor)}${icon("win-max", iconColor)}${icon("win-close", iconColor)}</span></span></div>`
    : "";
  const input = s.showInput
    ? `${opts.live ? renderBoxBar(state, opts.box) : ""}<div class="input-bar${opts.live && opts.box && (opts.box.replyTo || opts.box.attach) ? " joined" : ""}"><span class="ib-plus" data-act="box-attach" title="Upload an image">${icon("plus", iconColor)}</span>${opts.live ? `<input class="ph ib-input" placeholder="${esc(placeholder)}" aria-label="Send a message">` : `<span class="ph">${esc(placeholder)}</span>`}<span class="icons">${["gift", "gif", "sticker", "emoji", "apps"]
        .map((n) => {
          const act = { gif: "box-gif", emoji: "box-emoji" }[n];
          return act ? `<span data-act="${act}" title="${n === "gif" ? "Send a GIF" : "Emoji"}">${icon(n, iconColor)}</span>` : icon(n, iconColor);
        })
        .join("")}</span></div>`
    : "";
  const showTypingRow = s.showInput || (s.typing && opts.typingUserId !== undefined);
  const bottom =
    input || showTypingRow
      ? `<div class="bottom">${showTypingRow ? renderTyping(state, opts.typingUserId, opts.phase) : ""}${input}</div>`
      : "";

  root.classList.toggle("has-titlebar", !!titleBar);
  const profile = dmU && s.showProfile ? renderProfile(state, dmU, opts.live) : "";
  root.innerHTML = `${titleBar}<div class="frame-body">${sidebar}<div class="main">${header}<div class="main-body"><div class="chat-col"><div class="chat-scroll"><div class="chat-list">${renderMessages(
    state,
    count,
    opts.animateIndex ?? -1,
  )}</div></div>${bottom}</div>${profile}</div></div></div>`;
}
