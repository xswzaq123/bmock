// Floating UI for the preview: a right-click menu and an emoji picker.
import { EMOJI, esc } from "./markdown.js";

let open = null;

export function closePopups() {
  open?.remove();
  open = null;
}

function place(el, x, y) {
  document.body.append(el);
  open = el;
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  el.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
}

document.addEventListener("pointerdown", (e) => {
  if (open && !open.contains(e.target)) closePopups();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && open) closePopups();
});
addEventListener("blur", closePopups);
addEventListener("resize", closePopups);

/**
 * @param {number} x
 * @param {number} y
 * @param {Array<{label:string, action?:Function, danger?:boolean, hint?:string} | "-">} items
 * @param {string} [title]
 */
export function showMenu(x, y, items, title) {
  closePopups();
  const menu = document.createElement("div");
  menu.className = "ctx-menu";
  if (title) {
    const t = document.createElement("div");
    t.className = "ctx-title";
    t.textContent = title;
    menu.append(t);
  }
  items.forEach((it, i) => {
    if (it === "-") {
      if (i > 0 && items[i - 1] !== "-") menu.append(Object.assign(document.createElement("div"), { className: "ctx-sep" }));
      return;
    }
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ctx-item" + (it.danger ? " danger" : "");
    // iconHtml is app-generated markup (status dots), never user text.
    b.innerHTML = `<span class="ctx-label">${it.iconHtml ? `<span class="ctx-icon">${it.iconHtml}</span>` : ""}${esc(it.label)}</span>${
      it.hint ? `<span class="ctx-hint">${esc(it.hint)}</span>` : ""
    }${it.checked ? '<span class="ctx-check">✓</span>' : ""}`;
    b.addEventListener("click", (e) => {
      // Actions that open a picker need the click position.
      const pos = { x: e.clientX, y: e.clientY };
      closePopups();
      it.action?.(pos);
    });
    menu.append(b);
  });
  place(menu, x, y);
}

const QUICK = ["👍", "❤️", "😂", "😭", "🔥", "💀", "👀", "🎉", "😮", "🙏", "💯", "😡"];

export function showEmojiPicker(x, y, onPick) {
  closePopups();
  const box = document.createElement("div");
  box.className = "emoji-picker";
  const search = Object.assign(document.createElement("input"), { placeholder: "Search or type any emoji…", className: "ep-search" });
  const grid = document.createElement("div");
  grid.className = "ep-grid";
  const all = Object.entries(EMOJI).filter(([, e], i, arr) => arr.findIndex(([, e2]) => e2 === e) === i);

  const fill = (q) => {
    grid.replaceChildren();
    const list = q ? all.filter(([n]) => n.includes(q.toLowerCase().replace(/:/g, ""))) : [...QUICK.map((e) => ["", e]), ...all];
    const seen = new Set();
    for (const [name, e] of list) {
      if (seen.has(e)) continue;
      seen.add(e);
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = e;
      b.title = name ? `:${name}:` : e;
      b.addEventListener("click", () => {
        closePopups();
        onPick(e);
      });
      grid.append(b);
    }
  };
  search.addEventListener("input", () => fill(search.value.trim()));
  search.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      const first = grid.querySelector("button");
      const typed = search.value.trim();
      // Typed a literal emoji (not a search word)? Use it directly.
      if (typed && /\p{Extended_Pictographic}/u.test(typed)) {
        closePopups();
        onPick(typed);
      } else first?.click();
    } else if (e.key === "Escape") closePopups();
  });
  fill("");
  box.append(search, grid);
  place(box, x, y);
  search.focus();
}
