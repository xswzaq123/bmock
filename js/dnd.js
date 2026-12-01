// Delegated drag-to-reorder for lists that are re-rendered often (sidebar editor and preview sidebar).
// Draggable items carry data-kind ("server" | "cat" | "ch") and data-id. A channel can also be dropped
// onto a category. With `handle`, a drag only starts from that handle (so inputs inside rows stay usable).

const compatible = (src, kind) => kind === src.kind || (src.kind === "ch" && kind === "cat");

export function enableReorder(root, onDrop, { handle = null } = {}) {
  let src = null;

  const clear = () =>
    root.querySelectorAll(".drop-before, .drop-after").forEach((el) => el.classList.remove("drop-before", "drop-after"));

  // Walk up from the pointer to the nearest item this drag can land on (e.g. a category box around a channel row).
  const targetFor = (e) => {
    if (!src) return null;
    let t = e.target.closest?.("[data-kind]");
    while (t && root.contains(t) && !compatible(src, t.dataset.kind)) t = t.parentElement?.closest("[data-kind]");
    return t && root.contains(t) ? t : null;
  };

  if (handle) {
    root.addEventListener("pointerdown", (e) => {
      const item = e.target.closest("[data-kind]");
      if (item && root.contains(item)) item.draggable = !!e.target.closest(handle);
    });
  }

  root.addEventListener("dragstart", (e) => {
    const item = e.target.closest?.("[data-kind]");
    if (!item || !root.contains(item) || !item.draggable) return;
    e.stopPropagation();
    src = { ...item.dataset };
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", src.id);
    item.classList.add("dragging");
  });

  root.addEventListener("dragend", (e) => {
    const item = e.target.closest?.("[data-kind]");
    item?.classList.remove("dragging");
    if (handle && item) item.draggable = false;
    clear();
    src = null;
  });

  root.addEventListener("dragover", (e) => {
    const t = targetFor(e);
    if (!t) return;
    e.preventDefault();
    clear();
    const r = t.getBoundingClientRect();
    t.classList.add(e.clientY > r.top + r.height / 2 ? "drop-after" : "drop-before");
  });

  root.addEventListener("drop", (e) => {
    const t = targetFor(e);
    if (!t) return;
    e.preventDefault();
    const after = t.classList.contains("drop-after");
    const from = src;
    clear();
    src = null;
    if (from.id !== t.dataset.id) onDrop(from, { ...t.dataset }, after);
  });
}
