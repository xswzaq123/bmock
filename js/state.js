// App state: users + messages as data, persisted to localStorage, with undo/redo.

const KEY = "bmock:v1";
// One-time move of data saved under the app's old names, so nothing is lost after the rename.
for (const old of Object.keys(localStorage)) {
  const m = old.match(/^(?:discord-mockup|discordify|mockord):(.+)$/);
  if (!m) continue;
  if (localStorage.getItem("bmock:" + m[1]) === null) localStorage.setItem("bmock:" + m[1], localStorage.getItem(old));
  localStorage.removeItem(old);
}
const UNDO_LIMIT = 50;

export const DEFAULT_SETTINGS = {
  theme: "dark", // dark | light | amoled
  width: 720, // chat column width (px)
  height: 600, // preview/PNG height (px), 0 = grow with content
  fontScale: 1,
  clock: "12h", // 12h | 24h
  tsStyle: "relative", // relative | time | full
  viewerId: "", // user whose @mentions get the yellow highlight
  showHeader: true,
  showInput: true,
  showSidebar: true,
  showTitleBar: true, // desktop window title bar
  view: "server", // server | dm  (the home button switches to the direct-messages page)
  dmUserId: "", // whose DM is open ("" = first user that isn't the main user)
  showProfile: true, // DM profile panel on the right
  // Sidebar: server list (rail) and channel categories. Always cloned, never mutated in place.
  servers: [{ id: "s1", name: "My Server", icon: "" }],
  activeServerId: "s1",
  categories: [
    {
      id: "c1",
      name: "Text Channels",
      type: "text",
      channels: [
        { id: "ch1", name: "general" },
        { id: "ch2", name: "memes" },
        { id: "ch3", name: "gaming" },
      ],
    },
    { id: "c2", name: "Voice Channels", type: "voice", channels: [{ id: "ch4", name: "General" }] },
  ],
  activeChannelId: "ch1",
  panelStatus: "", // custom status under the name in the user panel ("" = show the presence label)
  presence: "online", // online | idle | dnd | invisible | streaming
  micMuted: false,
  deafened: false,
  homeIcon: "", // custom image for the DM/home button (empty = built-in bmock logo)
  panelBg: "", // data URL for the user panel background (empty = plain)
  // playback / video
  typing: true,
  typingMs: 1500,
  delayMs: 800,
  startCount: 0, // messages already visible when playback starts
  tailMs: 1500,
  sound: true,
  exportBg: "theme", // theme | transparent | green | custom
  exportBgV: 2, // bumped when the exportBg default changed from "transparent" to "theme"
  exportBgColor: "#00ff00",
  pngScale: 3,
  videoSize: "1920x1080",
  videoFormat: "mp4", // mp4 | webm
  fps: 30,
  videoZoom: 2,
};

export const uid = () => Math.random().toString(36).slice(2, 10);

const pad = (n) => String(n).padStart(2, "0");
export const toLocal = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const nowLocal = () => toLocal(new Date());
export function addMinutes(ts, mins) {
  const d = new Date(ts);
  return isNaN(d) ? nowLocal() : toLocal(new Date(d.getTime() + mins * 60000));
}

const AVATAR_BGS = [
  "#5865f2", "#757e8a", "#3ba55c", "#faa61a", "#ed4245", "#eb459e",
  "#1abc9c", "#3498db", "#9b59b6", "#e67e22", "#e91e63", "#2ecc71", "#f1c40f", "#607d8b",
];
export const randomAvatarBg = () => AVATAR_BGS[Math.floor(Math.random() * AVATAR_BGS.length)];

// Letter avatar: first character of the name on `bg` (or a colour derived from the name).
export function initialsAvatar(name, bg) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const x = c.getContext("2d");
  let h = 0;
  for (const ch of name || "?") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  x.fillStyle = bg || AVATAR_BGS[h % AVATAR_BGS.length];
  x.fillRect(0, 0, 128, 128);
  x.fillStyle = "#fff";
  x.font = "bold 60px sans-serif";
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillText([...(name || "?").trim()][0]?.toUpperCase() || "?", 64, 68);
  return c.toDataURL("image/png");
}

// Downscale an uploaded image to a data URL so it survives reloads and fits in localStorage.
export async function imageToDataURL(file, max, quality = 0.9) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/webp", quality);
}

// Message image from a file. GIFs are kept as-is so they stay animated in the preview
// (exports capture a single frame); other images are downscaled to save storage.
const readAsDataURL = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });

// Message image from a file. Reasonably sized images (and GIFs) are kept byte-for-byte so they stay sharp
// in 3x exports; only very large photos are scaled down (to 2048px, high quality).
export async function attachmentFromFile(file) {
  if (file.type === "image/gif") {
    if (file.size <= 4 * 1024 * 1024) return readAsDataURL(file);
    alert("That GIF is over 4 MB, so it was saved as a still image to keep storage small.");
    return imageToDataURL(file, 2048, 0.95);
  }
  if (file.size <= 2.5 * 1024 * 1024) {
    const bmp = await createImageBitmap(file);
    const big = Math.max(bmp.width, bmp.height) > 2560;
    bmp.close?.();
    if (!big) return readAsDataURL(file);
  }
  return imageToDataURL(file, 2048, 0.95);
}

export function blankMessage() {
  return {
    id: uid(),
    userId: "",
    text: "",
    ts: nowLocal(),
    replyTo: null,
    reactions: "", // "👍 3!, 😂 1" — "!" marks the viewer's own reaction
    attachment: null,
    edited: false,
    delayMs: null, // null = use settings default
    typingMs: null,
  };
}

const msg = (userId, text, ts, extra = {}) => ({ ...blankMessage(), userId, text, ts, ...extra });
const today = () => nowLocal().slice(0, 10);

// Cat avatars, named after their background colour (cat3/cat4 are recoloured copies of cat2/cat1).
const cat = (id, name, color, n) => (tag = "") => ({ id, name, color, avatar: `images/cat${n}.jpeg`, tag });
const yellowMeow = cat("yellow", "Yellow Meow", "#ffdc6c", 1);
const greenMeow = cat("green", "Green Meow", "#018400", 2);
const blueMeow = cat("blue", "Blue Meow", "#4080eb", 3);
const pinkMeow = cat("pink", "Pink Meow", "#ff9ecb", 4);

export const TEMPLATES = {
  blank: {
    label: "＋ New blank",
    blank: true,
    build: () => ({ users: [], messages: [] }),
  },
  cats: {
    label: "Two cats (default)",
    build: () => {
      const d = today();
      return {
        users: [yellowMeow(), greenMeow()],
        messages: [msg("yellow", "How's it going?", `${d}T15:32`), msg("green", "Meow~", `${d}T15:35`)],
      };
    },
  },
  announcement: {
    label: "Server announcement",
    build: () => {
      const d = today();
      const a = msg(
        "blue",
        "## 📢 Announcement\n@everyone the community game night starts in **1 hour**!\nHead over to #events for details.",
        `${d}T18:00`,
        { reactions: "🎉 24!, 👍 12, 🔥 7" },
      );
      return {
        users: [blueMeow("BOT"), yellowMeow(), pinkMeow()],
        messages: [
          a,
          msg("yellow", "let's gooo :fire:", `${d}T18:02`, { replyTo: a.id }),
          msg("pink", "saving a seat for @Yellow Meow", `${d}T18:03`),
        ],
      };
    },
  },
  squad: {
    label: "Gaming squad",
    build: () => {
      const d = today();
      const q = msg("yellow", "anyone up for a match tonight?", `${d}T20:14`);
      return {
        users: [yellowMeow(), greenMeow(), blueMeow(), pinkMeow()],
        messages: [
          q,
          msg("green", "yeah give me 5 min", `${d}T20:15`),
          msg("blue", "same, just finishing dinner", `${d}T20:15`, { replyTo: q.id }),
          msg("pink", "i'm in :cat:", `${d}T20:15`),
          msg("yellow", "bet", `${d}T20:16`),
          msg("yellow", "🔥🔥🔥", `${d}T20:16`, { reactions: "😂 2, 💯 1!" }),
        ],
      };
    },
  },
};

export function defaultState() {
  return { version: 1, ...TEMPLATES.cats.build(), settings: structuredClone(DEFAULT_SETTINGS) };
}

// Validate/clean anything loaded from storage or an imported file.
export function normalize(raw) {
  if (!raw || !Array.isArray(raw.users) || !Array.isArray(raw.messages)) {
    throw new Error("Not a bmock file.");
  }
  const users = raw.users
    .filter((u) => u && u.id != null)
    .map((u) => ({
      id: String(u.id),
      name: String(u.name ?? "User"),
      color: String(u.color ?? "#ffffff"),
      avatar: String(u.avatar || ""),
      tag: ["BOT", "APP"].includes(u.tag) ? u.tag : "",
      font: typeof u.font === "string" ? u.font : "",
      presence: typeof u.presence === "string" ? u.presence : "online", // shown in the DM list / profile
      handle: typeof u.handle === "string" ? u.handle : String(u.name ?? "user").toLowerCase().replace(/\s+/g, ""),
      memberSince: typeof u.memberSince === "string" ? u.memberSince : "Jun 28, 2019",
      banner: typeof u.banner === "string" ? u.banner : "", // profile banner image (data URL)
      avatarBg: typeof u.avatarBg === "string" ? u.avatarBg : "", // set => avatar is a generated letter avatar
    }));
  for (const u of users) if (!u.avatar) u.avatar = initialsAvatar(u.name);
  const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
  const messages = raw.messages
    .filter((m) => m && m.id != null)
    .map((m) => ({
      ...blankMessage(),
      id: String(m.id),
      userId: String(m.userId ?? ""),
      text: String(m.text ?? ""),
      ts: String(m.ts ?? nowLocal()),
      replyTo: m.replyTo ? String(m.replyTo) : null,
      reactions: String(m.reactions ?? ""),
      attachment: typeof m.attachment === "string" ? m.attachment : null,
      edited: !!m.edited,
      delayMs: num(m.delayMs),
      typingMs: num(m.typingMs),
    }));
  return { version: 1, users, messages, settings: normalizeSettings(raw.settings || {}) };
}

// Merge with defaults and migrate the old flat sidebar settings (serverName / channels / channel).
export function normalizeSettings(rs) {
  const st = { ...structuredClone(DEFAULT_SETTINGS), ...rs };
  if (!Array.isArray(rs.servers) || !rs.servers.length) {
    st.servers = [{ id: uid(), name: String(rs.serverName || "My Server"), icon: "" }];
  }
  // Old saves still carry the previous default ("transparent"), which made exports look off-theme.
  if (!(rs.exportBgV >= 2)) {
    if (st.exportBg === "transparent") st.exportBg = "theme";
    st.exportBgV = 2;
  }
  st.servers = st.servers.map((sv) => ({
    id: String(sv.id ?? uid()),
    name: String(sv.name ?? "Server"),
    icon: String(sv.icon || ""),
    badge: Math.max(0, parseInt(sv.badge, 10) || 0), // red mention count on the icon
    unread: !!sv.unread, // small white pill on the left
  }));
  if (!st.servers.some((sv) => sv.id === st.activeServerId)) st.activeServerId = st.servers[0].id;

  if (!Array.isArray(rs.categories)) {
    const names = String(rs.channels ?? "general, memes, gaming")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const text = names.map((name) => ({ id: uid(), name }));
    st.categories = [
      { id: uid(), name: "Text Channels", type: "text", channels: text },
      { id: uid(), name: "Voice Channels", type: "voice", channels: [{ id: uid(), name: "General" }] },
    ];
    st.activeChannelId = (text.find((c) => c.name === rs.channel) || text[0])?.id ?? "";
  }
  st.categories = st.categories.map((c) => ({
    id: String(c.id ?? uid()),
    name: String(c.name ?? ""),
    type: c.type === "voice" ? "voice" : "text",
    channels: (Array.isArray(c.channels) ? c.channels : []).map((ch) => ({ id: String(ch.id ?? uid()), name: String(ch.name ?? "") })),
  }));
  if (st.panelStatus === "Online") st.panelStatus = ""; // old default; now derived from presence
  delete st.serverName;
  delete st.channels;
  delete st.channel;
  return st;
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return normalize(JSON.parse(raw));
  } catch (e) {
    console.warn("Could not load saved chat, starting fresh.", e);
  }
  return defaultState();
}

let warnedQuota = false;
let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
addEventListener("pagehide", () => saveNow());
document.addEventListener("visibilitychange", () => document.hidden && saveNow());
function saveNow() {
  clearTimeout(saveTimer);
  try {
    localStorage.setItem(KEY, JSON.stringify(store.state));
  } catch (e) {
    if (!warnedQuota) {
      warnedQuota = true;
      alert("Browser storage is full, so changes won't survive a reload. Remove large images or use Data → Export JSON.");
    }
  }
}

// Deep copy that shares strings (big image data URLs are never duplicated).
const clone = (v) =>
  Array.isArray(v) ? v.map(clone) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v;

const listeners = new Set();
const past = [];
const future = [];
const emit = () => listeners.forEach((fn) => fn());

export const store = {
  state: load(),
  subscribe: (fn) => listeners.add(fn),
  canUndo: () => past.length > 0,
  canRedo: () => future.length > 0,
};

// All mutations go through here so they're undoable and persisted.
export function update(fn) {
  past.push(clone(store.state));
  if (past.length > UNDO_LIMIT) past.shift();
  future.length = 0;
  fn(store.state);
  save();
  emit();
}

export function undo() {
  if (!past.length) return;
  future.push(store.state);
  store.state = past.pop();
  save();
  emit();
}

export function redo() {
  if (!future.length) return;
  past.push(store.state);
  store.state = future.pop();
  save();
  emit();
}

// Replace users/messages (template, import, reset) as one undoable step.
export function replaceChat(next, keepSettings = true) {
  update((s) => {
    s.users = next.users;
    s.messages = next.messages;
    if (!keepSettings) s.settings = normalizeSettings(next.settings || {});
  });
}
