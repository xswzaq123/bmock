// Single source of truth for playback timing, used by live preview playback and video export.

export function buildTimeline(state) {
  const s = state.settings;
  const msgs = state.messages;
  const start = Math.min(Math.max(0, s.startCount | 0), msgs.length);
  const events = [];
  let t = 0;
  for (let i = start; i < msgs.length; i++) {
    const m = msgs[i];
    t += m.delayMs ?? s.delayMs;
    const typing = s.typing ? (m.typingMs ?? s.typingMs) : 0;
    const typingStart = t;
    t += typing;
    events.push({ index: i, userId: m.userId, typingStart, appear: t });
  }
  return { start, events, duration: t + s.tailMs };
}

// What is on screen at time t (ms).
export function stateAt(tl, t) {
  let count = tl.start;
  let typing = null;
  let lastAppear = -Infinity;
  for (const e of tl.events) {
    if (t >= e.appear) {
      count = e.index + 1;
      lastAppear = e.appear;
    } else {
      if (t >= e.typingStart && e.appear > e.typingStart) typing = e.userId;
      break;
    }
  }
  return { count, typing, phase: Math.floor(t / 300) % 3, lastAppear };
}
