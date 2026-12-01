// UI wiring: editor panel, preview, playback, exports, shortcuts.
import {
  DEFAULT_SETTINGS,
  TEMPLATES,
  addMinutes,
  attachmentFromFile,
  blankMessage,
  defaultState,
  imageToDataURL,
  initialsAvatar,
  randomAvatarBg,
  normalize,
  nowLocal,
  replaceChat,
  redo,
  store,
  uid,
  undo,
  update,
} from "./js/state.js";
import { NAME_FONTS, PRESENCE, frameWidth, renderFrame, statusIcon } from "./js/render.js";
import { parseReactions, shortcodes } from "./js/markdown.js";
import { enableReorder } from "./js/dnd.js";
import { closePopups, showEmojiPicker, showMenu } from "./js/menu.js";
import { buildTimeline, stateAt } from "./js/timeline.js";
import { exportPNG, exportVideo } from "./js/export.js";

const $ = (sel) => document.querySelector(sel);
const S = () => store.state;
const preview = $("#preview");
const stage = $("#render-stage");

// Transient UI state (not persisted).
const ui = { userId: null, editingId: null, attach: null, boxReplyTo: null, boxAttach: null };

/* ---------------- multi-select & bulk delete ---------------- */
// Selections per list ("msg", "user", "sb"); sb holds "server:id" / "cat:id" / "ch:id".
const sel = { msg: new Set(), user: new Set(), sb: new Set() };
const lastPick = {};
function bulkIds(group) {
  const st = S();
  if (group === "msg") return st.messages.map((m) => m.id);
  if (group === "user") return st.users.map((u) => u.id);
  return [
    ...st.settings.servers.map((x) => "server:" + x.id),
    ...st.settings.categories.flatMap((c) => ["cat:" + c.id, ...c.channels.map((ch) => "ch:" + ch.id)]),
  ];
}
const syncBoxes = (g) => document.querySelectorAll(`.sel-box[data-group="${g}"]`).forEach((x) => (x.checked = sel[g].has(x.dataset.key)));
// Checkbox for one row. Shift-click selects the range since the last pick.
function selBox(group, key, label) {
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.className = "sel-box";
  cb.title = "Select (Shift-click for a range)";
  cb.setAttribute("aria-label", "Select " + (label || ""));
  cb.checked = sel[group].has(key);
  cb.dataset.group = group;
  cb.dataset.key = key;
  cb.draggable = false;
  cb.addEventListener("pointerdown", (e) => e.stopPropagation());
  cb.addEventListener("click", (e) => {
    e.stopPropagation();
    const ids = bulkIds(group);
    if (e.shiftKey && lastPick[group] && ids.includes(lastPick[group])) {
      const [i, j] = [ids.indexOf(lastPick[group]), ids.indexOf(key)].sort((x, y) => x - y);
      ids.slice(i, j + 1).forEach((k) => (cb.checked ? sel[group].add(k) : sel[group].delete(k)));
      syncBoxes(group);
    } else cb.checked ? sel[group].add(key) : sel[group].delete(key);
    lastPick[group] = key;
    renderBulk();
  });
  return cb;
}
const BULK_NOUN = { msg: "message", user: "user", sb: "item" };
function renderBulk() {
  for (const bar of document.querySelectorAll(".bulk[data-bulk]")) {
    const g = bar.dataset.bulk;
    const ids = bulkIds(g);
    for (const k of sel[g]) if (!ids.includes(k)) sel[g].delete(k);
    const n = sel[g].size;
    const allOn = n > 0 && n === ids.length;
    const btn = (text, fn, cls = "") =>
      Object.assign(document.createElement("button"), { type: "button", className: "bulk-btn " + cls, textContent: text, onclick: fn });
    bar.replaceChildren(
      btn(allOn ? "☑ Select none" : "☐ Select all", () => {
        sel[g] = allOn ? new Set() : new Set(ids);
        syncBoxes(g);
        document.querySelectorAll("#msg-list li").forEach((li) => li.classList.toggle("selected", sel.msg.has(li.dataset.id)));
        renderBulk();
      }),
    );
    bar.classList.toggle("active", n > 0);
    if (g === "msg") document.querySelectorAll("#msg-list li").forEach((li) => li.classList.toggle("selected", sel.msg.has(li.dataset.id)));
    if (n) {
      const count = document.createElement("span");
      count.className = "bulk-count";
      count.textContent = `${n} selected`;
      bar.append(count, btn(`🗑 Delete ${n} ${BULK_NOUN[g]}${n > 1 ? "s" : ""}`, () => bulkDelete(g), "danger"));
    }
  }
}
function bulkDelete(g) {
  const keys = new Set(sel[g]);
  if (!keys.size) return;
  const st = S();
  if (g === "user") {
    const msgs = st.messages.filter((m) => keys.has(m.userId)).length;
    if (!confirm(`Delete ${keys.size} user(s)${msgs ? ` and their ${msgs} message(s)` : ""}? (Ctrl+Z undoes it)`)) return;
  } else if (g === "sb") {
    if (!st.settings.servers.some((x) => !keys.has("server:" + x.id))) return alert("Keep at least one server: unselect one and try again.");
    if (!confirm(`Delete ${keys.size} selected server(s) / categories / channels? (Ctrl+Z undoes it)`)) return;
  } else if (keys.size > 1 && !confirm(`Delete ${keys.size} messages? (Ctrl+Z undoes it)`)) return;
  if (g === "msg" && keys.has(ui.editingId)) resetComposer();
  sel[g].clear();
  update((s) => {
    if (g === "msg") s.messages = s.messages.filter((m) => !keys.has(m.id));
    else if (g === "user") {
      s.users = s.users.filter((u) => !keys.has(u.id));
      s.messages = s.messages.filter((m) => !keys.has(m.userId));
      if (keys.has(s.settings.viewerId)) s.settings.viewerId = "";
      if (keys.has(s.settings.dmUserId)) s.settings.dmUserId = "";
    } else {
      const t = s.settings;
      t.servers = t.servers.filter((x) => !keys.has("server:" + x.id));
      if (!t.servers.some((x) => x.id === t.activeServerId)) t.activeServerId = t.servers[0].id;
      t.categories = t.categories.filter((c) => !keys.has("cat:" + c.id));
      t.categories.forEach((c) => (c.channels = c.channels.filter((ch) => !keys.has("ch:" + ch.id))));
      if (!t.categories.some((c) => c.channels.some((ch) => ch.id === t.activeChannelId))) t.activeChannelId = firstTextChannelId(t);
    }
  });
}
// Extra state the live preview's message box needs (reply target, pending image).
const boxInfo = () => ({ replyTo: ui.boxReplyTo, attach: ui.boxAttach });

/* ---------------- rendering ---------------- */

// Live preview render that keeps the rail / channel list / chat scrolled where the user left them
// (the chat sticks to the newest message when it was already at the bottom).
const SCROLLERS = [".rail", ".channels", ".dm-list", ".chat-scroll"];
function livePaint(st) {
  const prev = SCROLLERS.map((q) => {
    const el = preview.querySelector(q);
    return el && { top: el.scrollTop, bottom: el.scrollHeight - el.scrollTop - el.clientHeight < 4 };
  });
  renderFrame(preview, st, { live: true, box: boxInfo() });
  SCROLLERS.forEach((q, i) => {
    const el = preview.querySelector(q);
    if (!el) return;
    if (q === ".chat-scroll" && (!prev[i] || prev[i].bottom)) {
      el.scrollTop = el.scrollHeight;
      // images finish loading after this; keep the newest message in view
      el.querySelectorAll("img").forEach((im) => !im.complete && im.addEventListener("load", () => (el.scrollTop = el.scrollHeight), { once: true }));
    }
    else if (prev[i]) el.scrollTop = prev[i].top;
  });
}

function render() {
  stopPlayback();
  const st = S();
  if (!st.users.some((u) => u.id === ui.userId)) ui.userId = st.users[0]?.id ?? null;
  if (ui.editingId && !st.messages.some((m) => m.id === ui.editingId)) resetComposer();
  if (ui.boxReplyTo && !st.messages.some((m) => m.id === ui.boxReplyTo)) ui.boxReplyTo = null;
  livePaint(st);
  fitPreview();
  renderUsers();
  renderUserEdit();
  renderMsgList();
  renderReplyOptions();
  syncSettings();
  syncPanelBgPicker();
  syncHomeIconPicker();
  syncInspectorExtras();
  syncFloatTools();
  renderSidebarEditor();
  $("#undo").disabled = !store.canUndo();
  $("#redo").disabled = !store.canRedo();
}

function renderUsers() {
  const box = $("#user-list");
  box.replaceChildren();
  for (const u of S().users) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "user-chip" + (u.id === ui.userId ? " active" : "");
    const isMain = u.id === mainUserId();
    b.title = "Speak as " + u.name + (isMain ? " (main user)" : "");
    const img = new Image();
    img.src = u.avatar;
    const name = document.createElement("span");
    name.textContent = u.name;
    name.style.color = u.color;
    b.append(img, name);
    if (isMain) {
      const star = document.createElement("span");
      star.className = "main-star";
      star.textContent = "★";
      b.append(star);
    }
    b.onclick = () => selectUser(u.id);
    const wrap = document.createElement("span");
    wrap.className = "chip-wrap";
    wrap.append(selBox("user", u.id, u.name), b);
    box.append(wrap);
  }
  const add = document.createElement("button");
  add.type = "button";
  add.className = "user-chip add";
  add.textContent = "+ Add user";
  add.onclick = () => {
    const id = uid();
    const name = `User${S().users.length + 1}`;
    ui.userId = id;
    const avatarBg = randomAvatarBg();
    update((s) => s.users.push({ id, name, color: "#ffffff", avatar: initialsAvatar(name, avatarBg), avatarBg, tag: "", font: "" }));
    $("#ue-name").value = name;
    $("#ue-name").select();
  };
  box.append(add);
  renderBulk();
}

// The "you" of the mockup: shown in the sidebar user panel and gets the @mention highlight.
const mainUserId = () => {
  const { users, settings } = S();
  return users.some((u) => u.id === settings.viewerId) ? settings.viewerId : users[0]?.id;
};

function selectUser(id) {
  ui.userId = id;
  renderUsers();
  renderUserEdit();
  renderSpeakers();
  if (ui.editingId) applyLiveEdit();
}

// Compact "Speaking as" picker in the composer (same selection as the Users list).
function renderSpeakers() {
  const box = $("#c-speaker");
  box.replaceChildren();
  for (const u of S().users) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "speaker" + (u.id === ui.userId ? " active" : "");
    b.title = `Speak as ${u.name}`;
    const img = new Image();
    img.src = u.avatar;
    const name = document.createElement("span");
    name.textContent = u.name;
    name.style.color = u.color;
    b.append(img, name);
    b.onclick = () => selectUser(u.id);
    box.append(b);
  }
}

function renderUserEdit() {
  const u = S().users.find((x) => x.id === ui.userId);
  $(".user-edit").classList.toggle("hidden", !u);
  if (!u) return;
  $("#ue-avatar").src = u.avatar;
  const isMain = u.id === mainUserId();
  $("#ue-main").textContent = isMain ? "★ Main user" : "★ Make main user";
  $("#ue-main").disabled = isMain;
  if (document.activeElement !== $("#ue-name")) $("#ue-name").value = u.name;
  $("#ue-color").value = /^#[0-9a-f]{6}$/i.test(u.color) ? u.color : "#ffffff";
  $("#ue-tag").value = u.tag;
  $("#ue-font").value = u.font || "";
  $("#ue-presence").value = u.presence || "online";
  if (document.activeElement !== $("#ue-handle")) $("#ue-handle").value = u.handle || "";
  if (document.activeElement !== $("#ue-since")) $("#ue-since").value = u.memberSince || "";
  $("#ue-banner-preview").src = u.banner || "";
  $("#ue-banner-preview").classList.toggle("hidden", !u.banner);
  $("#ue-banner-empty").classList.toggle("hidden", !!u.banner);
  $("#ue-banner-clear").classList.toggle("hidden", !u.banner);
}

const attachKind = (a) => (!a ? "" : /^data:image\/gif|\.gif(\?|$)/i.test(a) ? "GIF" : /^data:video|\.(mp4|webm)(\?|$)/i.test(a) ? "Video" : "Image");
const snippet = (m) => m.text.replace(/\s+/g, " ").trim() || (m.attachment ? `[${attachKind(m.attachment).toLowerCase()}]` : "(empty)");

function renderMsgList() {
  const list = $("#msg-list");
  list.replaceChildren();
  const umap = new Map(S().users.map((u) => [u.id, u]));
  for (const m of S().messages) {
    const u = umap.get(m.userId);
    const li = document.createElement("li");
    li.draggable = true;
    li.dataset.id = m.id;
    if (m.id === ui.editingId) li.classList.add("editing");
    const grip = document.createElement("span");
    grip.className = "grip";
    grip.textContent = "⋮⋮";
    const img = new Image();
    img.src = u?.avatar || "";
    const name = document.createElement("b");
    name.textContent = u?.name ?? "?";
    name.style.color = u?.color ?? "";
    const text = document.createElement("span");
    text.className = "snip";
    text.textContent = m.text.trim() ? snippet(m) : "";
    if (m.attachment) {
      const k = attachKind(m.attachment);
      const tag = document.createElement("span");
      tag.className = "att-tag " + k.toLowerCase();
      tag.textContent = (k === "GIF" ? "GIF" : k === "Video" ? "🎞 Video" : "🖼 Image");
      tag.title = `Has ${k === "Image" ? "an image" : k === "GIF" ? "a GIF" : "a video"}`;
      text.prepend(tag);
    }
    const actions = document.createElement("span");
    actions.className = "row-actions";
    for (const [act, label, title] of [
      ["up", "↑", "Move up"],
      ["down", "↓", "Move down"],
      ["dup", "⧉", "Duplicate"],
      ["del", "✕", "Delete"],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.act = act;
      b.textContent = label;
      b.title = title;
      actions.append(b);
    }
    li.append(grip, selBox("msg", m.id, snippet(m)), img, name, text, actions);
    list.append(li);
  }
  renderBulk();
}

function renderReplyOptions() {
  const sel = $("#c-reply");
  const keep = sel.value;
  sel.replaceChildren(new Option("— none —", ""));
  const umap = new Map(S().users.map((u) => [u.id, u]));
  S().messages.forEach((m, i) => {
    if (m.id === ui.editingId) return;
    const label = `${i + 1}. ${umap.get(m.userId)?.name ?? "?"}: ${snippet(m)}`;
    sel.append(new Option(label.length > 60 ? label.slice(0, 59) + "…" : label, m.id));
  });
  sel.value = [...sel.options].some((o) => o.value === keep) ? keep : "";
  updateReplyPill();
}

function updateReplyPill() {
  const id = $("#c-reply").value;
  const m = S().messages.find((x) => x.id === id);
  $("#c-reply-pill").classList.toggle("hidden", !m);
  if (!m) return;
  const name = S().users.find((u) => u.id === m.userId)?.name ?? "?";
  $("#c-reply-pill span").textContent = `Replying to ${name}: ${snippet(m)}`;
}

function syncSettings() {
  const viewer = $("#viewer-select");
  viewer.replaceChildren(new Option("— first user —", ""), ...S().users.map((u) => new Option(u.name, u.id)));
  for (const el of document.querySelectorAll("[data-setting]")) {
    if (el === document.activeElement && el.tagName !== "SELECT") continue;
    const v = S().settings[el.dataset.setting];
    if (el.type === "checkbox") el.checked = !!v;
    else el.value = v;
  }
}

/* ---------------- users ---------------- */

const editUser = (fn) => update((s) => fn(s.users.find((u) => u.id === ui.userId)));

$("#ue-name").addEventListener("change", (e) => {
  const v = e.target.value.trim();
  if (!v) return;
  editUser((u) => {
    u.name = v;
    if (u.avatarBg) u.avatar = initialsAvatar(v, u.avatarBg); // keep the letter avatar in sync with the name
  });
});
$("#ue-color").addEventListener("change", (e) => editUser((u) => (u.color = e.target.value)));
$("#ue-tag").addEventListener("change", (e) => editUser((u) => (u.tag = e.target.value)));
for (const [key, f] of Object.entries(NAME_FONTS)) $("#ue-font").append(new Option(f.label, key));
$("#ue-font").addEventListener("change", (e) => editUser((u) => (u.font = e.target.value)));
$("#ue-presence").addEventListener("change", (e) => editUser((u) => (u.presence = e.target.value)));
$("#ue-handle").addEventListener("change", (e) => editUser((u) => (u.handle = e.target.value.trim())));
$("#ue-since").addEventListener("change", (e) => editUser((u) => (u.memberSince = e.target.value.trim())));
$("#ue-banner-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const url = await imageToDataURL(file, 800);
  editUser((u) => (u.banner = url));
});
$("#ue-banner-clear").addEventListener("click", () => editUser((u) => (u.banner = "")));
for (const sel of ["#ue-presence", "#presence-select"])
  for (const [key, p] of Object.entries(PRESENCE)) $(sel).append(new Option(key === "invisible" ? "Invisible / Offline" : p.label, key));
$("#ue-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const url = await imageToDataURL(file, 128);
  editUser((u) => {
    u.avatar = url;
    u.avatarBg = "";
  });
});
$("#ue-main").addEventListener("click", () => {
  const id = ui.userId;
  update((s) => (s.settings.viewerId = id));
});
$("#ue-del").addEventListener("click", () => {
  const st = S();
  if (st.users.length <= 1) return alert("Keep at least one user.");
  const n = st.messages.filter((m) => m.userId === ui.userId).length;
  const u = st.users.find((x) => x.id === ui.userId);
  if (n && !confirm(`Delete ${u.name} and their ${n} message(s)? (Undo with Ctrl+Z)`)) return;
  const id = ui.userId;
  update((s) => {
    s.users = s.users.filter((x) => x.id !== id);
    s.messages = s.messages.filter((m) => m.userId !== id);
    if (s.settings.viewerId === id) s.settings.viewerId = "";
  });
});

/* ---------------- composer ---------------- */

const nextTs = () => {
  const m = S().messages;
  return m.length ? addMinutes(m[m.length - 1].ts, 1) : nowLocal();
};
const numOrNull = (v) => (v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Number(v)));

function updateAttachUI() {
  $("#c-attach-clear").classList.toggle("hidden", !ui.attach);
  $("#c-attach-preview").src = ui.attach || "";
  $("#c-attach-preview").classList.toggle("hidden", !ui.attach);
  $("#c-attach-empty").classList.toggle("hidden", !!ui.attach);
}

// Everything the composer currently describes, as message fields.
function composerFields() {
  return {
    userId: ui.userId,
    text: $("#c-text").value.replace(/\s+$/, ""),
    ts: $("#c-ts").value || nextTs(),
    replyTo: $("#c-reply").value || null,
    reactions: $("#c-react").value.trim(),
    attachment: ui.attach,
    edited: $("#c-edited").checked,
    delayMs: numOrNull($("#c-delay").value),
    typingMs: numOrNull($("#c-typing").value),
  };
}

// While editing an existing message, every change in the composer is applied straight away
// (one undo step each), so images, reactions etc. update without pressing anything.
function applyLiveEdit() {
  const id = ui.editingId;
  const m = id && S().messages.find((x) => x.id === id);
  if (!m) return;
  const f = composerFields();
  if (!f.text.trim() && !f.attachment) return; // never leave an empty message behind
  if (Object.keys(f).every((k) => (m[k] ?? null) === (f[k] ?? null))) return;
  update((s) => Object.assign(s.messages.find((x) => x.id === id), f));
}
let liveTextTimer = 0;
$("#c-text").addEventListener("input", () => {
  if (!ui.editingId) return;
  clearTimeout(liveTextTimer);
  liveTextTimer = setTimeout(applyLiveEdit, 350);
});
$("#composer").addEventListener("change", (e) => {
  if (ui.editingId && e.target.id !== "c-attach") applyLiveEdit();
});

// Reactions as chips: emoji · count · −/+ · ★ (you reacted) · ✕, plus an emoji picker to add one.
function renderReactChips() {
  const box = $("#c-react-chips");
  const rs = parseReactions($("#c-react").value);
  box.replaceChildren();
  rs.forEach((r, i) => {
    const chip = document.createElement("span");
    chip.className = "react-chip" + (r.me ? " me" : "");
    const btn = (text, title, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.title = title;
      b.onclick = () => {
        fn();
        $("#c-react").value = serializeReactions(rs);
        renderReactChips();
        applyLiveEdit();
      };
      return b;
    };
    const emoji = document.createElement("span");
    emoji.className = "rc-emoji";
    emoji.textContent = r.emoji;
    const count = document.createElement("span");
    count.className = "rc-count";
    count.textContent = r.count;
    chip.append(
      emoji,
      count,
      btn("−", "One less", () => r.count--),
      btn("+", "One more", () => r.count++),
      btn(r.me ? "★" : "☆", r.me ? "You reacted (click to undo)" : "Mark as your reaction", () => {
        r.me = !r.me;
        r.count += r.me ? 1 : -1;
      }),
      btn("✕", "Remove reaction", () => (r.count = 0)),
    );
    box.append(chip);
  });
  const add = document.createElement("button");
  add.type = "button";
  add.className = "react-add";
  add.textContent = "🙂 Add reaction";
  add.onclick = () => {
    const rect = add.getBoundingClientRect();
    showEmojiPicker(rect.left, rect.bottom + 4, (emoji) => {
      const list = parseReactions($("#c-react").value);
      const ex = list.find((x) => x.emoji === emoji);
      if (ex) ex.count++;
      else list.push({ emoji, count: 1, me: true });
      $("#c-react").value = serializeReactions(list);
      renderReactChips();
      applyLiveEdit();
    });
  };
  box.append(add);
}

function resetComposer() {
  ui.editingId = null;
  ui.attach = null;
  $("#c-text").value = "";
  $("#c-ts").value = nextTs();
  $("#c-reply").value = "";
  updateReplyPill();
  $("#c-react").value = "";
  $("#c-edited").checked = false;
  $("#c-delay").value = "";
  $("#c-typing").value = "";
  $("#c-attach").value = "";
  $("#composer-title").textContent = "New message";
  $("#c-submit").textContent = "Add message";
  $("#c-cancel").classList.add("hidden");
  $("#c-delete").classList.add("hidden");
  $("#c-hint").textContent = "Ctrl+Enter send · Alt+↑/↓ speaker · ? all shortcuts";
  updateAttachUI();
  renderReactChips();
}

function startEdit(id, focus = true) {
  const m = S().messages.find((x) => x.id === id);
  if (!m) return;
  showTab("chat");
  ui.editingId = id;
  ui.userId = m.userId;
  ui.attach = m.attachment;
  renderReplyOptions();
  $("#c-text").value = m.text;
  $("#c-ts").value = m.ts;
  $("#c-reply").value = m.replyTo ?? "";
  updateReplyPill();
  $("#c-react").value = m.reactions;
  $("#c-edited").checked = m.edited;
  $("#c-delay").value = m.delayMs ?? "";
  $("#c-typing").value = m.typingMs ?? "";
  $("#c-attach").value = "";
  $("#composer-title").textContent = "Edit message";
  $("#c-submit").textContent = "Done";
  $("#c-cancel").classList.add("hidden");
  $("#c-delete").classList.remove("hidden");
  $("#c-hint").textContent = "Changes apply instantly · Ctrl+Z to undo · Esc to finish";
  renderReactChips();
  if (m.delayMs != null || m.typingMs != null) $("#composer details").open = true;
  updateAttachUI();
  renderUsers();
  renderUserEdit();
  renderMsgList();
  if (focus) $("#c-text").focus();
}

function cancelEdit() {
  resetComposer();
  renderMsgList();
  renderReplyOptions();
}

$("#composer").addEventListener("submit", (e) => {
  e.preventDefault();
  if (ui.editingId) {
    clearTimeout(liveTextTimer);
    applyLiveEdit();
    cancelEdit();
    return;
  }
  const text = $("#c-text").value.replace(/\s+$/, "");
  if ((!text.trim() && !ui.attach) || !ui.userId) return;
  const fields = {
    userId: ui.userId,
    text,
    ts: $("#c-ts").value || nextTs(),
    replyTo: $("#c-reply").value || null,
    reactions: $("#c-react").value.trim(),
    attachment: ui.attach,
    edited: $("#c-edited").checked,
    delayMs: numOrNull($("#c-delay").value),
    typingMs: numOrNull($("#c-typing").value),
  };
  const editing = ui.editingId;
  ui.editingId = null;
  update((s) => {
    if (editing) Object.assign(s.messages.find((m) => m.id === editing), fields);
    else s.messages.push({ id: uid(), ...fields });
  });
  resetComposer();
  render();
  $("#c-text").focus();
});
$("#c-cancel").addEventListener("click", cancelEdit);
$("#c-delete").addEventListener("click", () => {
  const id = ui.editingId;
  if (!id) return;
  resetComposer();
  update((s) => (s.messages = s.messages.filter((m) => m.id !== id)));
});
$("#c-reply").addEventListener("change", updateReplyPill);
$("#c-reply-clear").addEventListener("click", () => {
  $("#c-reply").value = "";
  updateReplyPill();
  applyLiveEdit();
});
$("#c-attach").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  ui.attach = await attachmentFromFile(file);
  e.target.value = "";
  updateAttachUI();
  applyLiveEdit();
});
$("#c-attach-clear").addEventListener("click", () => {
  ui.attach = null;
  $("#c-attach").value = "";
  updateAttachUI();
  if (ui.editingId) {
    const m = S().messages.find((x) => x.id === ui.editingId);
    // Removing the image from an image-only message would leave it empty: say so instead.
    if (m && !$("#c-text").value.trim()) {
      ui.attach = m.attachment;
      updateAttachUI();
      return alert("This message has no text, so the image can't be removed. Add some text first, or delete the message.");
    }
    applyLiveEdit();
  }
});

/* ---------------- message list ---------------- */

let dragId = null;
const list = $("#msg-list");
list.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-act]");
  const li = e.target.closest("li");
  if (!li) return;
  const id = li.dataset.id;
  if (!btn || btn.dataset.act === "edit") return startEdit(id);
  if (btn.dataset.act === "del") {
    update((s) => (s.messages = s.messages.filter((m) => m.id !== id)));
  } else if (btn.dataset.act === "up" || btn.dataset.act === "down") {
    moveMessage(
      S().messages.findIndex((m) => m.id === id),
      btn.dataset.act === "up" ? -1 : 1,
    );
  } else if (btn.dataset.act === "dup") {
    update((s) => {
      const i = s.messages.findIndex((m) => m.id === id);
      s.messages.splice(i + 1, 0, { ...structuredClone(s.messages[i]), id: uid() });
    });
  }
});
list.addEventListener("dragstart", (e) => {
  const li = e.target.closest("li");
  dragId = li?.dataset.id ?? null;
  e.dataTransfer.effectAllowed = "move";
  li?.classList.add("dragging");
});
list.addEventListener("dragend", (e) => e.target.closest("li")?.classList.remove("dragging"));
list.addEventListener("dragover", (e) => {
  const li = e.target.closest("li");
  if (!li || !dragId) return;
  e.preventDefault();
  const r = li.getBoundingClientRect();
  const after = e.clientY > r.top + r.height / 2;
  li.classList.toggle("drop-after", after);
  li.classList.toggle("drop-before", !after);
});
list.addEventListener("dragleave", (e) => e.target.closest("li")?.classList.remove("drop-before", "drop-after"));
list.addEventListener("drop", (e) => {
  const li = e.target.closest("li");
  if (!li || !dragId) return;
  e.preventDefault();
  const after = li.classList.contains("drop-after");
  li.classList.remove("drop-before", "drop-after");
  const targetId = li.dataset.id;
  const moving = dragId;
  dragId = null;
  if (moving === targetId) return;
  update((s) => {
    const [item] = s.messages.splice(
      s.messages.findIndex((m) => m.id === moving),
      1,
    );
    const to = s.messages.findIndex((m) => m.id === targetId) + (after ? 1 : 0);
    s.messages.splice(to, 0, item);
  });
});

/* ---------------- preview ---------------- */

const serializeReactions = (rs) =>
  rs
    .filter((r) => r.count > 0)
    .map((r) => `${r.emoji} ${r.count}${r.me ? "!" : ""}`)
    .join(", ");

function addReaction(msgId, emoji) {
  update((s) => {
    const m = s.messages.find((x) => x.id === msgId);
    const rs = parseReactions(m.reactions);
    const ex = rs.find((r) => r.emoji === emoji);
    if (ex && !ex.me) {
      ex.me = true;
      ex.count++;
    } else if (!ex) rs.push({ emoji, count: 1, me: true });
    m.reactions = serializeReactions(rs);
  });
}

// Re-render only the preview (keeps whatever is typed in the message box).
function refreshPreview() {
  const box = preview.querySelector(".ib-input");
  const typed = box?.value ?? "";
  const focused = document.activeElement === box;
  livePaint(S());
  fitPreview();
  const nb = preview.querySelector(".ib-input");
  if (nb) {
    nb.value = typed;
    if (focused) nb.focus();
  }
}

function insertIntoBox(text) {
  const box = preview.querySelector(".ib-input");
  if (!box) return;
  const at = box.selectionStart ?? box.value.length;
  box.value = box.value.slice(0, at) + text + box.value.slice(box.selectionEnd ?? at);
  box.focus();
  box.selectionStart = box.selectionEnd = at + text.length;
}

function previewAction(act, d, pos = { x: 0, y: 0 }) {
  const st = S().settings;
  switch (act) {
    case "server-activate":
      if (st.activeServerId !== d.id || st.view !== "server")
        update((s) => {
          s.settings.activeServerId = d.id;
          s.settings.view = "server";
        });
      break;
    case "home":
      if (st.view !== "dm") update((s) => (s.settings.view = "dm"));
      break;
    case "dm-open":
      if (st.dmUserId !== d.id || st.view !== "dm")
        update((s) => {
          s.settings.dmUserId = d.id;
          s.settings.view = "dm";
        });
      break;
    case "toggle-profile":
      update((s) => (s.settings.showProfile = !s.settings.showProfile));
      break;
    case "ch-activate":
      if (st.activeChannelId !== d.id) update((s) => (s.settings.activeChannelId = d.id));
      break;
    case "server-add":
      update((s) => s.settings.servers.push({ id: uid(), name: "New Server", icon: "" }));
      break;
    case "ch-add":
      update((s) => {
        const c = findCat(s.settings, d.id);
        c.channels.push({ id: uid(), name: c.type === "voice" ? "Voice" : "new-channel" });
      });
      break;
    case "panel-presence":
      showMenu(pos.x, pos.y, presenceItems(), "Set Status");
      break;
    case "toggle-mute":
      update((s) => {
        const st = s.settings;
        // Unmuting while deafened undeafens too, as in the real client.
        if (st.deafened) st.deafened = st.micMuted = false;
        else st.micMuted = !st.micMuted;
      });
      break;
    case "toggle-deafen":
      update((s) => (s.settings.deafened = !s.settings.deafened));
      break;
    case "panel-user":
      selectUser(d.id);
      showTab("people");
        $(".user-edit").scrollIntoView({ block: "nearest", behavior: "smooth" });
      break;
    case "react":
      update((s) => {
        const m = s.messages.find((x) => x.id === d.id);
        const rs = parseReactions(m.reactions);
        const r = rs[Number(d.i)];
        if (!r) return;
        r.me = !r.me;
        r.count += r.me ? 1 : -1;
        m.reactions = serializeReactions(rs);
      });
      break;
    case "react-add":
      showEmojiPicker(pos.x, pos.y, (emoji) => addReaction(d.id, emoji));
      break;
    case "panel-bg":
      pickImage("panel", "");
      break;
    case "box-attach":
      pickImage("box", "");
      break;
    case "box-gif":
      pickImage("box", "", "image/gif");
      break;
    case "box-emoji":
      showEmojiPicker(pos.x, pos.y - 380, (emoji) => insertIntoBox(emoji));
      break;
    case "box-cancel-reply":
      ui.boxReplyTo = null;
      refreshPreview();
      break;
    case "box-cancel-attach":
      ui.boxAttach = null;
      refreshPreview();
      break;
  }
}

// Raw (un-rendered) value behind each double-click-editable element in the preview.
function editableValue(kind, id) {
  const st = S();
  switch (kind) {
    case "msg-text":
      return st.messages.find((m) => m.id === id)?.text;
    case "user-name":
      return st.users.find((u) => u.id === id)?.name;
    case "server-name":
      return st.settings.servers.find((x) => x.id === id)?.name;
    case "cat-name":
      return findCat(st.settings, id)?.name;
    case "ch-name":
      return findChannel(st.settings, id)?.name;
    case "panel-status":
      return st.settings.panelStatus;
    case "user-handle":
      return st.users.find((u) => u.id === id)?.handle;
    case "user-since":
      return st.users.find((u) => u.id === id)?.memberSince;
  }
}

function applyEditable(s, kind, id, v) {
  const st = s.settings;
  switch (kind) {
    case "msg-text": {
      const m = s.messages.find((x) => x.id === id);
      if (v.trim() || m.attachment) m.text = v;
      break;
    }
    case "user-name": {
      const u = s.users.find((x) => x.id === id);
      if (!v.trim()) return;
      u.name = v.trim();
      if (u.avatarBg) u.avatar = initialsAvatar(u.name, u.avatarBg);
      break;
    }
    case "server-name":
      st.servers.find((x) => x.id === id).name = v.trim() || "Server";
      break;
    case "cat-name":
      findCat(st, id).name = v.trim();
      break;
    case "ch-name":
      findChannel(st, id).name = v.trim() || "channel";
      break;
    case "panel-status":
      st.panelStatus = v.trim();
      break;
    case "user-handle":
      s.users.find((x) => x.id === id).handle = v.trim();
      break;
    case "user-since":
      s.users.find((x) => x.id === id).memberSince = v.trim();
      break;
  }
}

function startInlineEdit(el) {
  const kind = el.dataset.edit;
  const id = el.dataset.id;
  const raw = editableValue(kind, id);
  if (raw == null) return;
  const multiline = kind === "msg-text";
  el.textContent = raw; // edit the raw text (markdown source), not the rendered HTML
  el.contentEditable = "plaintext-only";
  el.classList.add("inline-editing");
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  getSelection().removeAllRanges();
  getSelection().addRange(range);

  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    const v = el.innerText.replace(/\n$/, "");
    el.contentEditable = "false";
    if (commit && v !== raw) update((s) => applyEditable(s, kind, id, v));
    else render();
  };
  el.addEventListener("keydown", (e) => {
    e.stopPropagation(); // keep app shortcuts (Space = play, Ctrl+Z) out of the edit
    if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    } else if (e.key === "Enter" && !(multiline && e.shiftKey)) {
      e.preventDefault();
      finish(true);
    }
  });
  el.addEventListener("blur", () => finish(true), { once: true });
}

// One hidden file picker for images chosen from the preview (server icons, user avatars).
const previewFile = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", hidden: true });
document.body.append(previewFile);
function pickImage(kind, id, accept = "image/*") {
  previewFile.accept = accept;
  previewFile.dataset.kind = kind;
  previewFile.dataset.id = id;
  previewFile.click();
}
previewFile.addEventListener("change", async () => {
  const file = previewFile.files[0];
  const { kind, id } = previewFile.dataset;
  previewFile.value = "";
  if (!file) return;
  if (kind === "attach" || kind === "box") {
    const url = await attachmentFromFile(file);
    if (kind === "box") {
      ui.boxAttach = url;
      refreshPreview();
      preview.querySelector(".ib-input")?.focus();
    } else update((s) => (s.messages.find((x) => x.id === id).attachment = url));
    return;
  }
  const url = await imageToDataURL(file, kind === "banner" || kind === "panel" ? 800 : 128);
  update((s) => {
    if (kind === "server") {
      const sv = s.settings.servers.find((x) => x.id === id);
      if (sv) sv.icon = url;
    } else if (kind === "panel") {
      s.settings.panelBg = url;
    } else if (kind === "home") {
      s.settings.homeIcon = url;
    } else if (kind === "banner") {
      const u = s.users.find((x) => x.id === id);
      if (u) u.banner = url;
    } else if (kind === "avatar") {
      const u = s.users.find((x) => x.id === id);
      if (u) {
        u.avatar = url;
        u.avatarBg = "";
      }
    }
  });
});

// Swap a timestamp for a date-time picker; Enter/blur saves, Esc cancels.
function startTsEdit(el) {
  const id = el.dataset.ts;
  const m = S().messages.find((x) => x.id === id);
  if (!m) return;
  const input = Object.assign(document.createElement("input"), { type: "datetime-local", value: m.ts, className: "ts-editor" });
  el.replaceChildren(input);
  el.classList.add("ts-editing");
  input.focus();
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    if (commit && input.value && input.value !== m.ts) update((s) => (s.messages.find((x) => x.id === id).ts = input.value));
    else render();
  };
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
}

// The preview's own message box: Enter sends as the selected speaker.
preview.addEventListener("keydown", (e) => {
  const box = e.target.closest(".ib-input");
  if (!box || e.key !== "Enter" || e.shiftKey) return;
  e.preventDefault();
  const text = box.value.replace(/\s+$/, "");
  if ((!text.trim() && !ui.boxAttach) || !ui.userId) return;
  const msg = { ...blankMessage(), id: uid(), userId: ui.userId, text, ts: nextTs(), replyTo: ui.boxReplyTo, attachment: ui.boxAttach };
  ui.boxReplyTo = null;
  ui.boxAttach = null;
  update((s) => s.messages.push(msg));
  resetComposer();
  preview.querySelector(".ib-input")?.focus();
});

preview.addEventListener("click", (e) => {
  if (playRaf || e.target.closest(".inline-editing, .ts-editing, .ib-input")) return;
  const sp = e.target.closest(".md-spoiler");
  if (sp) return sp.classList.toggle("revealed");
  const a = e.target.closest("[data-act]");
  if (a) return previewAction(a.dataset.act, a.dataset, { x: e.clientX, y: e.clientY });
  const m = e.target.closest(".msg");
  if (m) startEdit(m.dataset.id, false);
});
preview.addEventListener("dblclick", (e) => {
  if (playRaf || e.target.closest(".ts-editing, .ib-input")) return;
  const av = e.target.closest("[data-avatar]");
  if (av) return pickImage("avatar", av.dataset.avatar);
  const banner = e.target.closest("[data-banner]");
  if (banner) return pickImage("banner", banner.dataset.banner);
  const img = e.target.closest("[data-attach]");
  if (img) return pickImage("attach", img.dataset.attach);
  const ts = e.target.closest("[data-ts]");
  if (ts) return startTsEdit(ts);
  const ed = e.target.closest("[data-edit]");
  if (ed) {
    e.preventDefault();
    return startInlineEdit(ed);
  }
  const server = e.target.closest(".rail-item[data-id]");
  if (server) pickImage("server", server.dataset.id);
});
enableReorder(preview, reorder);

/* ---------------- preview right-click menu ---------------- */

const clickEl = (el) => el && startInlineEdit(el);
const editTarget = (sel) => preview.querySelector(sel);

function messageMenu(m, target) {
  const st = S();
  const i = st.messages.findIndex((x) => x.id === m.id);
  const u = st.users.find((x) => x.id === m.userId);
  return [
    { label: "Add Reaction", action: (p) => showEmojiPicker(p.x, p.y, (e) => addReaction(m.id, e)) },
    {
      label: "Reply",
      action: () => {
        ui.boxReplyTo = m.id;
        refreshPreview();
        preview.querySelector(".ib-input")?.focus();
      },
    },
    "-",
    { label: "Edit Message", hint: "dbl-click", action: () => clickEl(editTarget(`[data-edit="msg-text"][data-id="${m.id}"]`)) },
    { label: "Edit in Composer", action: () => startEdit(m.id) },
    { label: "Change Time", action: () => { const t = editTarget(`[data-ts="${m.id}"]`); if (t) startTsEdit(t); } },
    { label: m.edited ? "Remove “(edited)”" : "Mark as Edited", action: () => update((s) => (s.messages[i].edited = !s.messages[i].edited)) },
    "-",
    { label: m.attachment ? "Replace Image / GIF" : "Add Image / GIF", action: () => pickImage("attach", m.id) },
    m.attachment ? { label: "Remove Image", action: () => update((s) => (s.messages[i].attachment = null)) } : "-",
    "-",
    { label: "Move Up", action: () => moveMessage(i, -1) },
    { label: "Move Down", action: () => moveMessage(i, 1) },
    { label: "Duplicate", action: () => update((s) => s.messages.splice(i + 1, 0, { ...structuredClone(s.messages[i]), id: uid() })) },
    "-",
    ...(u && target?.closest("[data-avatar], .name") ? userItems(u) : []),
    { label: "Delete Message", danger: true, action: () => update((s) => s.messages.splice(i, 1)) },
  ];
}

function moveMessage(i, dir) {
  const j = i + dir;
  if (j < 0 || j >= S().messages.length) return;
  update((s) => ([s.messages[i], s.messages[j]] = [s.messages[j], s.messages[i]]));
}

function userItems(u) {
  return [
    { label: `Speak as ${u.name}`, action: () => selectUser(u.id) },
    { label: "Change Avatar", action: () => pickImage("avatar", u.id) },
    { label: "Rename", action: () => clickEl(editTarget(`[data-edit="user-name"][data-id="${u.id}"]`)) },
    { label: "Make Main User", action: () => update((s) => (s.settings.viewerId = u.id)) },
    {
      label: "Edit in Inspector",
      action: () => {
        selectUser(u.id);
        showTab("people");
        $(".user-edit").scrollIntoView({ block: "nearest", behavior: "smooth" });
      },
    },
    "-",
  ];
}

function reactionMenu(msgId, idx) {
  const change = (fn) =>
    update((s) => {
      const m = s.messages.find((x) => x.id === msgId);
      const rs = parseReactions(m.reactions);
      if (rs[idx]) fn(rs, rs[idx]);
      m.reactions = serializeReactions(rs);
    });
  return [
    { label: "Toggle My Reaction", action: () => change((rs, r) => ((r.me = !r.me), (r.count += r.me ? 1 : -1))) },
    { label: "Count +1", action: () => change((rs, r) => r.count++) },
    { label: "Count −1", action: () => change((rs, r) => r.count--) },
    { label: "Change Emoji", action: (p) => showEmojiPicker(p.x, p.y, (e) => change((rs, r) => (r.emoji = e))) },
    "-",
    { label: "Remove Reaction", danger: true, action: () => change((rs, r) => (r.count = 0)) },
  ];
}

function serverMenu(id) {
  const st = S().settings;
  const sv = st.servers.find((x) => x.id === id);
  return [
    { label: "Make Current", action: () => update((s) => (s.settings.activeServerId = id)) },
    {
      label: "Rename",
      action: () => {
        if (st.activeServerId !== id) update((s) => (s.settings.activeServerId = id));
        clickEl(editTarget(`[data-edit="server-name"][data-id="${id}"]`));
      },
    },
    { label: "Change Image", action: () => pickImage("server", id) },
    sv.icon ? { label: "Remove Image", action: () => update((s) => (s.settings.servers.find((x) => x.id === id).icon = "")) } : "-",
    "-",
    {
      label: sv.badge ? `Change Badge (${sv.badge})` : "Add Notification Badge",
      action: () => {
        const v = prompt("Notification count to show on this server (0 to remove):", sv.badge || 1);
        if (v == null) return;
        update((s) => (s.settings.servers.find((x) => x.id === id).badge = Math.max(0, parseInt(v, 10) || 0)));
      },
    },
    sv.badge ? { label: "Clear Badge", action: () => update((s) => (s.settings.servers.find((x) => x.id === id).badge = 0)) } : "-",
    {
      label: sv.unread ? "Mark as Read" : "Mark as Unread",
      action: () => update((s) => (s.settings.servers.find((x) => x.id === id).unread = !sv.unread)),
    },
    "-",
    { label: "Add Server", action: () => previewAction("server-add", {}) },
    {
      label: "Delete Server",
      danger: true,
      action: () => {
        if (S().settings.servers.length <= 1) return alert("Keep at least one server.");
        update((s) => {
          s.settings.servers = s.settings.servers.filter((x) => x.id !== id);
          if (s.settings.activeServerId === id) s.settings.activeServerId = s.settings.servers[0].id;
        });
      },
    },
  ];
}

function channelMenu(id) {
  const st = S().settings;
  const cat = st.categories.find((c) => c.channels.some((ch) => ch.id === id));
  return [
    cat.type === "text" ? { label: "Make Current", action: () => update((s) => (s.settings.activeChannelId = id)) } : "-",
    { label: "Rename", action: () => clickEl(editTarget(`.channels [data-edit="ch-name"][data-id="${id}"]`)) },
    { label: "Add Channel Here", action: () => previewAction("ch-add", { id: cat.id }) },
    "-",
    {
      label: "Delete Channel",
      danger: true,
      action: () =>
        update((s) => {
          const c = findCat(s.settings, cat.id);
          c.channels = c.channels.filter((ch) => ch.id !== id);
          if (s.settings.activeChannelId === id) s.settings.activeChannelId = firstTextChannelId(s.settings);
        }),
    },
  ];
}

function categoryMenu(id) {
  const c = findCat(S().settings, id);
  return [
    { label: "Rename", action: () => clickEl(editTarget(`[data-edit="cat-name"][data-id="${id}"]`)) },
    { label: "Add Channel", action: () => previewAction("ch-add", { id }) },
    {
      label: c.type === "text" ? "Make Voice Category" : "Make Text Category",
      action: () =>
        update((s) => {
          const cat = findCat(s.settings, id);
          cat.type = cat.type === "text" ? "voice" : "text";
          if (cat.type === "voice" && cat.channels.some((ch) => ch.id === s.settings.activeChannelId))
            s.settings.activeChannelId = firstTextChannelId(s.settings);
        }),
    },
    {
      label: "Add Category",
      action: () => update((s) => s.settings.categories.push({ id: uid(), name: "New Category", type: "text", channels: [{ id: uid(), name: "new-channel" }] })),
    },
    "-",
    {
      label: "Delete Category",
      danger: true,
      action: () =>
        update((s) => {
          s.settings.categories = s.settings.categories.filter((x) => x.id !== id);
          if (!s.settings.categories.some((x) => x.channels.some((ch) => ch.id === s.settings.activeChannelId)))
            s.settings.activeChannelId = firstTextChannelId(s.settings);
        }),
    },
  ];
}

function presenceItems() {
  const cur = S().settings.presence;
  return [
    ...Object.entries(PRESENCE).map(([key, p]) => ({
      label: p.label,
      iconHtml: statusIcon(key),
      checked: key === cur,
      action: () => update((s) => (s.settings.presence = key)),
    })),
    "-",
    { label: "Set Custom Status", action: () => clickEl(editTarget('[data-edit="panel-status"]')) },
    S().settings.panelStatus ? { label: "Clear Custom Status", action: () => update((s) => (s.settings.panelStatus = "")) } : "-",
  ];
}

function panelMenu() {
  const st = S();
  const main = st.users.find((u) => u.id === mainUserId());
  return [
    ...presenceItems(),
    "-",
    { label: S().settings.micMuted || S().settings.deafened ? "Unmute" : "Mute", action: () => previewAction("toggle-mute", {}) },
    { label: S().settings.deafened ? "Undeafen" : "Deafen", action: () => previewAction("toggle-deafen", {}) },
    "-",
    { label: "Change Background", action: () => pickImage("panel", "") },
    st.settings.panelBg ? { label: "Remove Background", action: () => update((s) => (s.settings.panelBg = "")) } : "-",
    "-",
    ...(main ? userItems(main) : []),
    ...st.users
      .filter((u) => u.id !== main?.id)
      .slice(0, 6)
      .map((u) => ({ label: `Switch to ${u.name}`, action: () => update((s) => (s.settings.viewerId = u.id)) })),
  ];
}

const dmUserIdNow = () => preview.querySelector(".dm-item.active")?.dataset.id ?? preview.querySelector(".pf-avatar")?.dataset.avatar;

function dmMenu(id, onProfile) {
  const u = S().users.find((x) => x.id === id);
  if (!u) return frameMenu();
  return [
    { label: "Open Message", action: () => previewAction("dm-open", { id }) },
    "-",
    ...Object.entries(PRESENCE).map(([key, p]) => ({
      label: key === "invisible" ? "Offline" : p.label,
      iconHtml: statusIcon(key),
      checked: (u.presence || "online") === key,
      action: () => update((s) => (s.users.find((x) => x.id === id).presence = key)),
    })),
    "-",
    ...(onProfile
      ? [
          { label: "Change Banner", action: () => pickImage("banner", id) },
          u.banner ? { label: "Remove Banner", action: () => update((s) => (s.users.find((x) => x.id === id).banner = "")) } : "-",
          { label: "Edit Username", action: () => clickEl(editTarget(`[data-edit="user-handle"][data-id="${id}"]`)) },
          { label: "Edit Member Since", action: () => clickEl(editTarget(`[data-edit="user-since"][data-id="${id}"]`)) },
          { label: "Hide Profile", action: () => previewAction("toggle-profile", {}) },
          "-",
        ]
      : []),
    ...userItems(u),
  ];
}

function frameMenu() {
  const st = S().settings;
  const toggle = (key, label) => ({ label: `${st[key] ? "Hide" : "Show"} ${label}`, action: () => update((s) => (s.settings[key] = !s.settings[key])) });
  return [
    { label: "New Message", action: () => preview.querySelector(".ib-input")?.focus() },
    S().settings.view === "dm"
      ? { label: "Go to Server", action: () => update((s) => (s.settings.view = "server")) }
      : { label: "Open Direct Messages", action: () => previewAction("home", {}) },
    { label: "Play", hint: "Space", action: play },
    "-",
    toggle("showSidebar", "Sidebar"),
    toggle("showHeader", "Channel Header"),
    toggle("showInput", "Message Box"),
    toggle("showTitleBar", "Title Bar"),
    "-",
    { label: "Export PNG", action: () => $("#export-png").click() },
    { label: "Export Video", action: () => $("#export-video").click() },
  ];
}

preview.addEventListener("contextmenu", (e) => {
  if (playRaf || e.target.closest(".inline-editing, .ts-editing, .ib-input")) return;
  e.preventDefault();
  const t = e.target;
  const reaction = t.closest('.reaction[data-act="react"]');
  const msg = t.closest(".msg");
  const server = t.closest(".rail-item[data-id]");
  const ch = t.closest(".ch[data-id]");
  const cat = t.closest(".ch-cat[data-id]");
  const dmItem = t.closest(".dm-item[data-id]");
  const profile = t.closest(".profile");
  let items;
  let title;
  if (reaction) {
    items = reactionMenu(reaction.dataset.id, Number(reaction.dataset.i));
    title = "Reaction";
  } else if (msg) {
    const m = S().messages.find((x) => x.id === msg.dataset.id);
    if (!m) return;
    items = messageMenu(m, t);
    title = "Message";
  } else if (dmItem || profile || t.closest(".dm-header")) {
    const id = dmItem?.dataset.id ?? dmUserIdNow();
    items = dmMenu(id, !!profile);
    title = S().users.find((u) => u.id === id)?.name ?? "User";
  } else if (t.closest(".home-item")) {
    items = [
      { label: "Open Direct Messages", action: () => previewAction("home", {}) },
      "-",
      { label: "Change Logo", action: () => pickImage("home", "") },
      S().settings.homeIcon ? { label: "Reset Logo", action: () => update((s) => (s.settings.homeIcon = "")) } : null,
    ].filter(Boolean);
    title = "Direct Messages";
  } else if (server) {
    items = serverMenu(server.dataset.id);
    title = "Server";
  } else if (ch) {
    items = channelMenu(ch.dataset.id);
    title = "Channel";
  } else if (cat) {
    items = categoryMenu(cat.dataset.id);
    title = "Category";
  } else if (t.closest(".user-panel")) {
    items = panelMenu();
    title = "User Panel";
  } else if (t.closest(".server")) {
    items = serverMenu(S().settings.activeServerId);
    title = "Server";
  } else if (t.closest(".header")) {
    const id = editTarget('.header [data-edit="ch-name"]')?.dataset.id;
    items = id ? channelMenu(id) : frameMenu();
    title = "Channel";
  } else {
    items = frameMenu();
  }
  showMenu(e.clientX, e.clientY, items, title);
});
preview.addEventListener("scroll", closePopups, true);

/* ---------------- settings ---------------- */

for (const el of document.querySelectorAll("[data-setting]")) {
  el.addEventListener("change", () => {
    const key = el.dataset.setting;
    let v = el.type === "checkbox" ? el.checked : el.value;
    if (typeof DEFAULT_SETTINGS[key] === "number") {
      v = Number(v);
      if (!Number.isFinite(v)) return syncSettings();
    }
    update((s) => (s.settings[key] = v));
  });
}

$("#panel-bg-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const url = await imageToDataURL(file, 800);
  update((s) => (s.settings.panelBg = url));
});
$("#panel-bg-clear").addEventListener("click", () => update((s) => (s.settings.panelBg = "")));
$("#home-icon-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const url = await imageToDataURL(file, 128);
  update((s) => (s.settings.homeIcon = url));
});
$("#home-icon-clear").addEventListener("click", () => update((s) => (s.settings.homeIcon = "")));
function syncHomeIconPicker() {
  const v = S().settings.homeIcon;
  $("#home-icon-preview").src = v || "";
  $("#home-icon-preview").classList.toggle("hidden", !v);
  $("#home-icon-empty").classList.toggle("hidden", !!v);
  $("#home-icon-clear").classList.toggle("hidden", !v);
}
function syncPanelBgPicker() {
  const bg = S().settings.panelBg;
  $("#panel-bg-preview").src = bg || "";
  $("#panel-bg-preview").classList.toggle("hidden", !bg);
  $("#panel-bg-empty").classList.toggle("hidden", !!bg);
  $("#panel-bg-clear").classList.toggle("hidden", !bg);
}

/* ---------------- sidebar editor ---------------- */

// Tiny element builder: attrs starting with "data-" become dataset entries, "text" sets textContent.
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") e.textContent = v;
    else if (k === "class") e.className = v;
    else if (k.startsWith("data-")) e.setAttribute(k, v);
    else e[k] = v;
  }
  e.append(...kids.filter((k) => k != null && k !== ""));
  return e;
}
const initialOf = (name) => [...String(name).trim()][0]?.toUpperCase() || "?";
const firstTextChannelId = (st) => st.categories.find((c) => c.type === "text" && c.channels.length)?.channels[0].id ?? "";
const sbEditor = $("#sb-editor");
const grip = () => h("span", { class: "sb-grip", text: "⋮⋮", title: "Drag to reorder" });
const findChannel = (st, id) => {
  for (const c of st.categories) for (const ch of c.channels) if (ch.id === id) return ch;
  return null;
};

// Move a server / category / channel next to another item (or into a category, for channels).
function reorder(src, tgt, after) {
  update((s) => {
    const st = s.settings;
    const move = (arr) => {
      const i = arr.findIndex((x) => x.id === src.id);
      if (i < 0) return;
      const [it] = arr.splice(i, 1);
      const j = arr.findIndex((x) => x.id === tgt.id);
      arr.splice(j < 0 ? arr.length : j + (after ? 1 : 0), 0, it);
    };
    if (src.kind === "server") move(st.servers);
    else if (src.kind === "cat") move(st.categories);
    else if (src.kind === "ch") {
      const from = st.categories.find((c) => c.channels.some((ch) => ch.id === src.id));
      if (!from) return;
      const [it] = from.channels.splice(
        from.channels.findIndex((ch) => ch.id === src.id),
        1,
      );
      if (tgt.kind === "cat") {
        const c = findCat(st, tgt.id);
        after ? c.channels.push(it) : c.channels.unshift(it);
      } else {
        const c = st.categories.find((c) => c.channels.some((ch) => ch.id === tgt.id));
        c.channels.splice(c.channels.findIndex((ch) => ch.id === tgt.id) + (after ? 1 : 0), 0, it);
      }
      const now = st.categories.find((c) => c.channels.some((ch) => ch.id === it.id));
      if (now.type === "voice" && st.activeChannelId === it.id) st.activeChannelId = firstTextChannelId(st);
    }
  });
}
const sbBtn = (act, text, title, extra = {}) => h("button", { type: "button", class: "sb-btn", text, title, "data-act": act, ...extra });

function renderSidebarEditor() {
  // Don't rebuild under the user's cursor while they're typing a name.
  const a = document.activeElement;
  if (sbEditor.contains(a) && a.tagName === "INPUT" && a.type !== "file") return;
  const st = S().settings;

  const servers = h("div", { class: "sb-list" });
  for (const sv of st.servers) {
    const on = sv.id === st.activeServerId;
    // Two lines per server: identity (icon, name) and state (shown, unread, badge).
    servers.append(
      h(
        "div",
        { class: "sb-server" + (on ? " active" : ""), "data-kind": "server", "data-id": sv.id },
        h(
          "div",
          { class: "sb-row" },
          grip(),
          selBox("sb", "server:" + sv.id, sv.name),
          h(
            "label",
            { class: "sb-icon", title: "Change server image" },
            sv.icon ? h("img", { src: sv.icon, alt: "" }) : h("span", { text: initialOf(sv.name) }),
            h("input", { type: "file", accept: "image/*", hidden: true, "data-act": "server-icon", "data-id": sv.id }),
          ),
          h("input", { class: "grow", value: sv.name, placeholder: "Server name", "data-field": "server-name", "data-id": sv.id }),
          sbBtn("server-del", "✕", "Remove server", { "data-id": sv.id, class: "sb-btn danger" }),
        ),
        h(
          "div",
          { class: "sb-sub" },
          h("button", {
            type: "button",
            class: "sb-chip" + (on ? " on" : ""),
            text: on ? "● Showing" : "○ Show",
            title: on ? "This server is shown in the preview" : "Show this server in the preview",
            "data-act": "server-activate",
            "data-id": sv.id,
          }),
          h("button", {
            type: "button",
            class: "sb-chip" + (sv.unread ? " on" : ""),
            text: sv.unread ? "◐ Unread" : "◯ Read",
            title: "Toggle the small unread marker",
            "data-act": "server-unread",
            "data-id": sv.id,
          }),
          h(
            "label",
            { class: "sb-chip sb-badge-wrap", title: "Notification badge count (0 = none)" },
            "🔔",
            h("input", { type: "number", min: 0, class: "sb-badge", value: sv.badge || "", placeholder: "0", "data-field": "server-badge", "data-id": sv.id }),
          ),
          sv.icon ? h("button", { type: "button", class: "sb-chip", text: "Remove image", "data-act": "server-clear-icon", "data-id": sv.id }) : null,
        ),
      ),
    );
  }

  const cats = h("div", { class: "sb-list" });
  for (const c of st.categories) {
    const type = h("select", { "data-field": "cat-type", "data-id": c.id, title: "Channel type" }, new Option("Text", "text"), new Option("Voice", "voice"));
    type.value = c.type;
    const box = h(
      "div",
      { class: "sb-cat", "data-kind": "cat", "data-id": c.id },
      h(
        "div",
        { class: "sb-row" },
        grip(),
        selBox("sb", "cat:" + c.id, c.name),
        h("input", { class: "grow sb-cat-name", value: c.name, placeholder: "Category name", "data-field": "cat-name", "data-id": c.id }),
        type,
        sbBtn("cat-del", "✕", "Remove category", { "data-id": c.id, class: "sb-btn danger" }),
      ),
    );
    for (const ch of c.channels) {
      const on = c.type === "text" && ch.id === st.activeChannelId;
      box.append(
        h(
          "div",
          { class: "sb-row sb-ch" + (on ? " active" : ""), "data-kind": "ch", "data-id": ch.id },
          grip(),
          selBox("sb", "ch:" + ch.id, ch.name),
          h("span", { class: "sb-glyph", text: c.type === "voice" ? "🔊" : "#" }),
          h("input", { class: "grow", value: ch.name, placeholder: "channel", "data-field": "ch-name", "data-id": ch.id, "data-cat": c.id }),
          c.type === "text"
            ? sbBtn("ch-activate", "●", on ? "Current channel" : "Make current channel", { "data-id": ch.id, class: "sb-btn dot" + (on ? " on" : "") })
            : null,
          sbBtn("ch-del", "✕", "Remove channel", { "data-id": ch.id, "data-cat": c.id, class: "sb-btn danger" }),
        ),
      );
    }
    box.append(h("button", { type: "button", class: "sb-add-ch", text: "+ Add channel", "data-act": "ch-add", "data-id": c.id }));
    cats.append(box);
  }

  sbEditor.replaceChildren(
    h("div", { class: "sub-h", text: "Servers" }),
    servers,
    h("button", { type: "button", class: "btn ghost small", text: "+ Add server", "data-act": "server-add" }),
    h("div", { class: "sub-h", text: "Categories & channels" }),
    cats,
    h("button", { type: "button", class: "btn ghost small", text: "+ Add category", "data-act": "cat-add" }),
  );
  renderBulk();
}

const findCat = (st, id) => st.categories.find((c) => c.id === id);

sbEditor.addEventListener("change", async (e) => {
  const t = e.target;
  const { id, field } = t.dataset;
  if (t.dataset.act === "server-icon") {
    const file = t.files[0];
    if (!file) return;
    const url = await imageToDataURL(file, 128);
    return update((s) => (s.settings.servers.find((x) => x.id === id).icon = url));
  }
  if (!field) return;
  const v = t.value.trim();
  t.blur(); // let the editor re-render with the new value
  update((s) => {
    const st = s.settings;
    if (field === "server-name") st.servers.find((x) => x.id === id).name = v || "Server";
    else if (field === "server-badge") st.servers.find((x) => x.id === id).badge = Math.max(0, parseInt(v, 10) || 0);
    else if (field === "cat-name") findCat(st, id).name = v;
    else if (field === "ch-name") findCat(st, t.dataset.cat).channels.find((x) => x.id === id).name = v || "channel";
    else if (field === "cat-type") {
      const c = findCat(st, id);
      c.type = v;
      if (v === "voice" && c.channels.some((ch) => ch.id === st.activeChannelId)) st.activeChannelId = firstTextChannelId(st);
      if (v === "text" && !st.activeChannelId) st.activeChannelId = firstTextChannelId(st);
    }
  });
});

sbEditor.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const { act, id, cat } = b.dataset;
  const st = S().settings;
  if (act === "server-del" && st.servers.length <= 1) return alert("Keep at least one server.");
  if (act === "cat-del") {
    const c = findCat(st, id);
    if (c.channels.length && !confirm(`Remove "${c.name}" and its ${c.channels.length} channel(s)? (Undo with Ctrl+Z)`)) return;
  }
  update((s) => {
    const st = s.settings;
    switch (act) {
      case "server-add": {
        const sv = { id: uid(), name: "New Server", icon: "" };
        st.servers.push(sv);
        break;
      }
      case "server-del":
        st.servers = st.servers.filter((x) => x.id !== id);
        if (st.activeServerId === id) st.activeServerId = st.servers[0].id;
        break;
      case "server-activate":
        st.activeServerId = id;
        break;
      case "server-unread": {
        const sv = st.servers.find((x) => x.id === id);
        sv.unread = !sv.unread;
        break;
      }
      case "server-clear-icon":
        st.servers.find((x) => x.id === id).icon = "";
        break;
      case "cat-add":
        st.categories.push({ id: uid(), name: "New Category", type: "text", channels: [{ id: uid(), name: "new-channel" }] });
        if (!st.activeChannelId) st.activeChannelId = firstTextChannelId(st);
        break;
      case "cat-del":
        st.categories = st.categories.filter((c) => c.id !== id);
        if (!st.categories.some((c) => c.channels.some((ch) => ch.id === st.activeChannelId))) st.activeChannelId = firstTextChannelId(st);
        break;
      case "ch-add": {
        const c = findCat(st, id);
        c.channels.push({ id: uid(), name: c.type === "voice" ? "Voice" : "new-channel" });
        if (!st.activeChannelId) st.activeChannelId = firstTextChannelId(st);
        break;
      }
      case "ch-del": {
        const c = findCat(st, cat);
        c.channels = c.channels.filter((ch) => ch.id !== id);
        if (st.activeChannelId === id) st.activeChannelId = firstTextChannelId(st);
        break;
      }
      case "ch-activate":
        st.activeChannelId = id;
        break;
    }
  });
});

enableReorder(sbEditor, reorder, { handle: ".sb-grip" });

/* ---------------- inspector: tabs & helpers ---------------- */

const TAB_KEY = "bmock:tab";
function showTab(tab) {
  if (!document.querySelector(`.tab[data-tab="${tab}"]`)) tab = "chat";
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  document.querySelectorAll(".panel section[data-tab]").forEach((sec) => sec.classList.toggle("hidden", sec.dataset.tab !== tab));
  localStorage.setItem(TAB_KEY, tab);
}
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
showTab(localStorage.getItem(TAB_KEY) || "chat");

// Segmented buttons (theme, page) write straight to a setting.
document.querySelectorAll(".seg[data-seg]").forEach((seg) =>
  seg.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (b && S().settings[seg.dataset.seg] !== b.dataset.value) update((s) => (s.settings[seg.dataset.seg] = b.dataset.value));
  }),
);
document.querySelectorAll("[data-click]").forEach((b) => b.addEventListener("click", () => $(b.dataset.click).click()));

function syncInspectorExtras() {
  const st = S();
  document.querySelectorAll(".seg[data-seg]").forEach((seg) =>
    seg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", st.settings[seg.dataset.seg] === b.dataset.value)),
  );
  document.querySelectorAll(".dm-only").forEach((el) => el.classList.toggle("hidden", st.settings.view !== "dm"));
  const main = st.users.find((u) => u.id === mainUserId());
  const dm = $("#dm-select");
  dm.replaceChildren(new Option("— first other user —", ""), ...st.users.filter((u) => u.id !== main?.id).map((u) => new Option(u.name, u.id)));
  dm.value = st.users.some((u) => u.id === st.settings.dmUserId && u.id !== main?.id) ? st.settings.dmUserId : "";
  renderSpeakers();
}

// Preview zoom: "Fit" shrinks the mockup to the available space (exports are unaffected).
const ZOOM_KEY = "bmock:zoom";
$("#zoom").value = localStorage.getItem(ZOOM_KEY) || "fit";
// The preview sits left-aligned in a box as wide as its widest page (DM page with the profile panel),
// so switching between server and DMs only adds/removes the panel on the right: nothing else moves
// and the "Fit" zoom stays the same.
const previewBox = Object.assign(document.createElement("div"), { id: "preview-box" });
preview.replaceWith(previewBox);
previewBox.append(preview);
function fitPreview() {
  const s = S().settings;
  const stableW = frameWidth({ ...s, view: s.showProfile && s.showSidebar ? "dm" : s.view });
  previewBox.style.width = `${stableW}px`;
  const z = $("#zoom").value;
  previewBox.style.zoom = "1";
  if (z !== "fit") {
    previewBox.style.zoom = z;
    return;
  }
  const wrap = $(".preview-wrap");
  const cs = getComputedStyle(wrap);
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const k = Math.min(1, (wrap.clientWidth - padX) / stableW, (wrap.clientHeight - padY) / preview.offsetHeight);
  previewBox.style.zoom = String(Math.max(0.25, k));
}
$("#zoom").addEventListener("change", () => {
  localStorage.setItem(ZOOM_KEY, $("#zoom").value);
  fitPreview();
  syncFloatTools();
});
// Refit at most once per frame while the window is being resized.
let fitQueued = false;
addEventListener("resize", () => {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => {
    fitQueued = false;
    fitPreview();
  });
});

/* ---------------- floating preview tools ---------------- */

const ZOOMS = ["0.25", "0.5", "0.75", "1", "1.25", "1.5", "2"];
const FT_KEY = "bmock:tools-hidden";
const floatTools = $("#float-tools");
const setToolsHidden = (hidden) => {
  floatTools.classList.toggle("hidden", hidden);
  $("#float-tools-show").classList.toggle("hidden", !hidden);
  localStorage.setItem(FT_KEY, hidden ? "1" : "");
};
setToolsHidden(!!localStorage.getItem(FT_KEY));
$("#float-tools-show").addEventListener("click", () => setToolsHidden(false));

function setZoom(value) {
  const sel = $("#zoom");
  if (![...sel.options].some((o) => o.value === value)) sel.append(new Option(`${Math.round(value * 100)}%`, value));
  sel.value = value;
  sel.dispatchEvent(new Event("change"));
}

floatTools.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const st = S().settings;
  if (b.dataset.ftToggle) return update((s) => (s.settings[b.dataset.ftToggle] = !s.settings[b.dataset.ftToggle]));
  if (b.dataset.ftSet) return st[b.dataset.ftSet] !== b.dataset.ftValue && update((s) => (s.settings[b.dataset.ftSet] = b.dataset.ftValue));
  const current = String(parseFloat(previewBox.style.zoom) || 1);
  switch (b.dataset.ftAction) {
    case "theme": {
      const order = ["dark", "light", "amoled"];
      update((s) => (s.settings.theme = order[(order.indexOf(s.settings.theme) + 1) % order.length]));
      break;
    }
    case "zoom-in":
      setZoom(ZOOMS.find((z) => parseFloat(z) > parseFloat(current) + 0.01) ?? ZOOMS.at(-1));
      break;
    case "zoom-out":
      setZoom([...ZOOMS].reverse().find((z) => parseFloat(z) < parseFloat(current) - 0.01) ?? ZOOMS[0]);
      break;
    case "zoom-fit":
      setZoom("fit");
      break;
    case "play":
      play();
      break;
    case "collapse":
      setToolsHidden(true);
      break;
  }
});

const setView = (view) => S().settings.view !== view && update((s) => (s.settings.view = view));
$("#page-switch").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-view]");
  if (b) setView(b.dataset.view);
});

function syncFloatTools() {
  const st = S().settings;
  $("#page-switch").querySelectorAll("button").forEach((b) => b.classList.toggle("on", st.view === b.dataset.view));
  floatTools.querySelectorAll("[data-ft-toggle]").forEach((b) => b.classList.toggle("on", !!st[b.dataset.ftToggle]));
  floatTools.querySelectorAll("[data-ft-set]").forEach((b) => b.classList.toggle("on", st[b.dataset.ftSet] === b.dataset.ftValue));
  floatTools.querySelector(".ft-dm").classList.toggle("hidden", st.view !== "dm");
  const z = $("#zoom").value;
  floatTools.querySelector(".ft-zoom").textContent = z === "fit" ? "Fit" : `${Math.round(parseFloat(z) * 100)}%`;
  floatTools.querySelector(".ft-play").textContent = $("#play").textContent.startsWith("■") ? "■" : "▶";
}

/* ---------------- playback ---------------- */

let playRaf = 0;
const sfx = () => {
  if (S().settings.sound) new Audio("sfx/notification.wav").play().catch(() => {});
};

function stopPlayback() {
  if (!playRaf) return;
  cancelAnimationFrame(playRaf);
  playRaf = 0;
  $("#play").textContent = "▶ Play";
  syncFloatTools();
  livePaint(S());
}

function play() {
  if (playRaf) return stopPlayback();
  const st = S();
  if (!st.messages.length) return;
  const tl = buildTimeline(st);
  const t0 = performance.now();
  let lastKey = "";
  let lastCount = tl.start;
  $("#play").textContent = "■ Stop";
  syncFloatTools();
  const tick = () => {
    const t = performance.now() - t0;
    const cur = stateAt(tl, t);
    const key = `${cur.count}|${cur.typing ?? ""}`;
    if (key !== lastKey) {
      const appeared = cur.count > lastCount;
      if (appeared) sfx();
      renderFrame(preview, st, {
        live: true,
        count: cur.count,
        typingUserId: cur.typing,
        animateIndex: appeared ? cur.count - 1 : -1,
      });
      lastKey = key;
      lastCount = cur.count;
    }
    if (t < tl.duration) playRaf = requestAnimationFrame(tick);
    else stopPlayback();
  };
  playRaf = requestAnimationFrame(tick);
}
$("#play").addEventListener("click", play);

/* ---------------- export ---------------- */

async function withOverlay(fn) {
  stopPlayback();
  const ac = new AbortController();
  const overlay = $("#overlay");
  const setProgress = (p, text) => {
    $("#overlay-prog").value = p;
    if (text) $("#overlay-text").textContent = text;
  };
  setProgress(0, "Working…");
  $("#overlay-cancel").onclick = () => ac.abort();
  overlay.classList.remove("hidden");
  stage.classList.add("active");
  try {
    const warnings = await fn(ac.signal, setProgress);
    if (warnings?.length) alert(warnings.join("\n"));
  } catch (e) {
    if (e.name !== "AbortError") {
      console.error(e);
      alert(`Export failed: ${e.message || e}`);
    }
  } finally {
    overlay.classList.add("hidden");
    stage.classList.remove("active");
    stage.replaceChildren();
    stage.removeAttribute("style");
  }
}

$("#export-png").addEventListener("click", () =>
  withOverlay(async (signal, progress) => {
    progress(0.5, "Rendering PNG…");
    await exportPNG(S(), stage);
  }),
);
$("#export-video").addEventListener("click", () =>
  withOverlay((signal, onProgress) => exportVideo(S(), stage, { signal, onProgress })),
);

/* ---------------- data ---------------- */

const tplSel = $("#template");
for (const [key, t] of Object.entries(TEMPLATES)) tplSel.append(new Option(t.label, key));
tplSel.addEventListener("change", () => {
  const t = TEMPLATES[tplSel.value];
  tplSel.value = "";
  if (!t) return;
  if (t.blank && (S().messages.length || S().users.length) && !confirm("Start a blank mockup? This clears all users, messages, servers and channels (Ctrl+Z undoes it)."))
    return;
  if (t.blank)
    update((s) => {
      s.users = [];
      s.messages = [];
      const sv = { id: uid(), name: "New Server", icon: "", badge: 0, unread: false };
      Object.assign(s.settings, { servers: [sv], activeServerId: sv.id, categories: [], activeChannelId: "", viewerId: "", dmUserId: "" });
    });
  else replaceChat(t.build());
  resetComposer();
});

$("#export-json").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(S(), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "bmock.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});
$("#import-json").addEventListener("click", () => $("#import-file").click());
$("#import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const data = normalize(JSON.parse(await file.text()));
    replaceChat(data, false);
    resetComposer();
  } catch (err) {
    alert(`Import failed: ${err.message}`);
  }
});

/* ---------------- shortcuts ---------------- */

// Undo/redo while editing a message also reloads the composer, so the next live edit
// doesn't re-apply what was just undone.
const reloadComposer = () => {
  if (ui.editingId && S().messages.some((m) => m.id === ui.editingId)) startEdit(ui.editingId, false);
};
const doUndo = () => (undo(), reloadComposer());
const doRedo = () => (redo(), reloadComposer());
$("#undo").addEventListener("click", doUndo);
$("#redo").addEventListener("click", doRedo);

document.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === "Enter" && e.target.id === "c-text") {
    e.preventDefault();
    $("#composer").requestSubmit();
    return;
  }
  if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    const users = S().users;
    if (!users.length) return;
    e.preventDefault();
    const i = users.findIndex((u) => u.id === ui.userId);
    selectUser(users[(i + (e.key === "ArrowDown" ? 1 : -1) + users.length) % users.length].id);
    return;
  }
  if (e.key === "Escape" && ui.editingId) return cancelEdit();
  // Ctrl shortcuts that work even while typing
  if (mod && !e.altKey) {
    const k = e.key.toLowerCase();
    const run = { e: () => $(e.shiftKey ? "#export-video" : "#export-png").click(), s: () => $("#export-json").click(), o: () => $("#import-json").click() }[k];
    if (run && (k !== "e" || !e.target.closest?.("[contenteditable]"))) {
      e.preventDefault();
      return run();
    }
  }
  if (mod && e.altKey && e.key.toLowerCase() === "n") {
    e.preventDefault();
    const sel = $("#template");
    sel.value = "blank";
    return sel.dispatchEvent(new Event("change"));
  }
  if (e.target.closest?.("input, textarea, select, [contenteditable=plaintext-only]")) return;
  if (mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    e.shiftKey ? doRedo() : doUndo();
  } else if (mod && e.key.toLowerCase() === "y") {
    e.preventDefault();
    doRedo();
  } else if (mod && e.key.toLowerCase() === "d" && ui.editingId) {
    e.preventDefault();
    const id = ui.editingId;
    let nid = uid();
    update((s) => {
      const i = s.messages.findIndex((m) => m.id === id);
      s.messages.splice(i + 1, 0, { ...structuredClone(s.messages[i]), id: nid });
    });
    startEdit(nid, false);
  } else if (e.key === "Delete" && ui.editingId && !mod) {
    e.preventDefault();
    $("#c-delete").click();
  } else if (mod || e.altKey) {
    return;
  } else if (e.key === "?") {
    e.preventDefault();
    $("#shortcuts").showModal();
  } else if (/^[1-5]$/.test(e.key)) {
    showTab(["chat", "people", "sidebar", "style", "export"][e.key - 1]);
  } else if (e.key.toLowerCase() === "n") {
    e.preventDefault();
    if (ui.editingId) cancelEdit();
    showTab("chat");
    $("#c-text").focus();
  } else if (e.key === "[" || e.key === "]") {
    const ms = S().messages;
    if (!ms.length) return;
    const i = ms.findIndex((m) => m.id === ui.editingId);
    const j = i < 0 ? (e.key === "[" ? ms.length - 1 : 0) : Math.max(0, Math.min(ms.length - 1, i + (e.key === "[" ? -1 : 1)));
    showTab("chat");
    startEdit(ms[j].id, false);
  } else if ("shb".includes(e.key.toLowerCase()) && e.key.length === 1) {
    const key = { s: "showSidebar", h: "showHeader", b: "showInput" }[e.key.toLowerCase()];
    update((s) => (s.settings[key] = !s.settings[key]));
  } else if (e.key.toLowerCase() === "f") {
    $("#zoom").value = "fit";
    fitPreview();
  } else if (e.key.toLowerCase() === "d") {
    e.preventDefault();
    setView(S().settings.view === "dm" ? "server" : "dm");
  } else if (e.key === " " && !e.target.closest("button")) {
    e.preventDefault();
    play();
  }
});

$("#shortcuts-btn").addEventListener("click", () => $("#shortcuts").showModal());
$("#shortcuts").addEventListener("click", (e) => e.target.id === "shortcuts" && e.target.close());

/* ---------------- inspector resize ---------------- */

const PANEL_MIN = 320;
const PANEL_MAX = 720;
const PANEL_KEY = "bmock:panel-w";
const app = $(".app");
const setPanelWidth = (w) => {
  const max = Math.min(PANEL_MAX, window.innerWidth - 300);
  const px = Math.round(Math.max(PANEL_MIN, Math.min(max, w)));
  app.style.setProperty("--panel-w", px + "px");
  return px;
};
setPanelWidth(Number(localStorage.getItem(PANEL_KEY)) || 420);
const resizer = $("#resizer");
resizer.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  resizer.setPointerCapture(e.pointerId);
  resizer.classList.add("dragging");
  document.body.classList.add("resizing");
});
resizer.addEventListener("pointermove", (e) => {
  if (resizer.hasPointerCapture(e.pointerId)) setPanelWidth(e.clientX);
});
resizer.addEventListener("pointerup", (e) => {
  resizer.releasePointerCapture(e.pointerId);
  resizer.classList.remove("dragging");
  document.body.classList.remove("resizing");
  localStorage.setItem(PANEL_KEY, setPanelWidth(e.clientX));
  fitPreview();
});
resizer.addEventListener("dblclick", () => localStorage.setItem(PANEL_KEY, setPanelWidth(420)));
window.addEventListener("resize", () => setPanelWidth(Number(localStorage.getItem(PANEL_KEY)) || 420));

/* ---------------- boot ---------------- */

store.subscribe(render);
resetComposer();
render();

// Exposed for debugging in the console.
window.__mockup = { store, defaultState };
