// Chat markdown -> safe HTML. All user text is escaped before any tags are added.

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const EMOJI = {
  smile: "😄", grin: "😁", joy: "😂", rofl: "🤣", slight_smile: "🙂", upside_down: "🙃", wink: "😉",
  heart_eyes: "😍", sunglasses: "😎", nerd: "🤓", thinking: "🤔", cry: "😢", sob: "😭", rage: "😡",
  pleading_face: "🥺", skull: "💀", clown: "🤡", ghost: "👻", eyes: "👀", salute: "🫡", melting_face: "🫠",
  party: "🥳", facepalm: "🤦", shrug: "🤷", wave: "👋", ok_hand: "👌", thumbsup: "👍", "+1": "👍",
  thumbsdown: "👎", "-1": "👎", clap: "👏", pray: "🙏", muscle: "💪", heart: "❤️", fire: "🔥", 100: "💯",
  sparkles: "✨", star: "⭐", zap: "⚡", tada: "🎉", rocket: "🚀", crown: "👑", moyai: "🗿", check: "✅",
  white_check_mark: "✅", x: "❌", warning: "⚠️", cat: "🐱", dog: "🐶", sweat_smile: "😅", smirk: "😏",
  fish: "🐟", tropical_fish: "🐠", blowfish: "🐡", shark: "🦈", whale: "🐳", dolphin: "🐬", octopus: "🐙",
  frog: "🐸", monkey: "🐒", see_no_evil: "🙈", unicorn: "🦄", snake: "🐍", turtle: "🐢", bug: "🐛",
  pizza: "🍕", burger: "🍔", coffee: "☕", beer: "🍺", cake: "🍰", cookie: "🍪", popcorn: "🍿",
  joy_cat: "😹", smiling_imp: "😈", alien: "👽", robot: "🤖", poop: "💩", angry: "😠", scream: "😱",
  flushed: "😳", yawning_face: "🥱", sleeping: "😴", hugging: "🤗", shushing_face: "🤫", zany_face: "🤪",
  star_struck: "🤩", innocent: "😇", relieved: "😌", unamused: "😒", weary: "😩", confused: "😕",
  neutral_face: "😐", expressionless: "😑", grimacing: "😬", hot_face: "🥵", cold_face: "🥶", exploding_head: "🤯",
  cowboy: "🤠", disguised_face: "🥸", yum: "😋", stuck_out_tongue: "😛", kissing_heart: "😘", heart_hands: "🫶",
  raised_hands: "🙌", point_right: "👉", point_left: "👈", point_up: "☝️", v: "✌️", middle_finger: "🖕",
  fingers_crossed: "🤞", writing_hand: "✍️", brain: "🧠", broken_heart: "💔", blue_heart: "💙",
  green_heart: "💚", purple_heart: "💜", black_heart: "🖤", sparkling_heart: "💖", boom: "💥", sweat_drops: "💦",
  dash: "💨", zzz: "💤", speech_balloon: "💬", thought_balloon: "💭", trophy: "🏆", medal: "🏅",
  video_game: "🎮", headphones: "🎧", musical_note: "🎵", camera: "📷", tv: "📺", computer: "💻",
  phone: "📱", bell: "🔔", lock: "🔒", key: "🔑", hammer: "🔨", gem: "💎", moneybag: "💰", dollar: "💵",
  gift: "🎁", balloon: "🎈", confetti_ball: "🎊", sun: "☀️", moon: "🌙", rainbow: "🌈", snowflake: "❄️",
  cloud: "☁️", earth: "🌍", rose: "🌹", sunflower: "🌻", eggplant: "🍆", peach: "🍑", cherry: "🍒",
  question: "❓", exclamation: "❗", no_entry: "⛔", red_circle: "🔴", green_circle: "🟢", arrow_up: "⬆️",
  arrow_down: "⬇️", ok: "🆗", new: "🆕", cool: "🆒", sos: "🆘", nail_care: "💅", troll: "🧌",
};

export const shortcodes = (s) => s.replace(/:([a-z0-9_+-]+):/gi, (m, n) => EMOJI[n.toLowerCase()] ?? m);

const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u;
export function isJumbo(text) {
  const t = shortcodes(text).trim();
  if (!t || !EMOJI_ONLY.test(t)) return false;
  const n = [...t.matchAll(/\p{Extended_Pictographic}/gu)].length;
  return n > 0 && n <= 27;
}

const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function inline(s) {
  return s
    .replace(/\|\|([^\n]+?)\|\|/g, '<span class="md-spoiler">$1</span>')
    .replace(/\*\*\*([^\n]+?)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*([^\n]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^\n]+?)__/g, "<u>$1</u>")
    .replace(/(^|[^\w*])\*(?!\s)([^\n*]+?)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/(^|\W)_([^\n_]+?)_(?!\w)/g, "$1<em>$2</em>")
    .replace(/~~([^\n]+?)~~/g, "<s>$1</s>");
}

/**
 * @param {string} text raw message text
 * @param {{names: string[], viewerName?: string}} ctx
 * @returns {{html: string, mentionsViewer: boolean}}
 */
export function parseMarkdown(text, ctx) {
  const slots = [];
  const hold = (h) => `\u0000${slots.push(h) - 1}\u0000`;
  let mentionsViewer = false;

  // Code first, so nothing inside it is formatted.
  const blockSlots = new Set();
  let s = text.replace(/\n?```(?:([\w+-]+)\n)?([\s\S]*?)```\n?/g, (m, lang, code) => {
    const h = hold(`<pre class="md-codeblock"><code>${esc(code.replace(/^\n|\n$/g, ""))}</code></pre>`);
    blockSlots.add(h);
    return `\n${h}\n`;
  });
  s = s.replace(/^\n/, "").replace(/\n$/, "");
  s = s.replace(/`([^`\n]+)`/g, (m, c) => hold(`<code class="md-code">${esc(c)}</code>`));
  s = esc(shortcodes(s));

  // Links and mentions are held so their text isn't run through italics etc.
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, label) => hold(`<span class="md-link">${label}</span>`));
  s = s.replace(/https?:\/\/[^\s<]+[^\s<.,:;"')\]]/g, (url) => hold(`<span class="md-link">${url}</span>`));
  s = s.replace(/@(everyone|here)\b/g, (m) => {
    mentionsViewer = true;
    return hold(`<span class="md-mention">${m}</span>`);
  });
  const names = [...new Set(ctx.names)].filter(Boolean).sort((a, b) => b.length - a.length);
  if (names.length) {
    const re = new RegExp(`@(${names.map((n) => reEsc(esc(n))).join("|")})(?![\\w])`, "g");
    s = s.replace(re, (m, name) => {
      if (ctx.viewerName && name === esc(ctx.viewerName)) mentionsViewer = true;
      return hold(`<span class="md-mention">@${name}</span>`);
    });
  }
  s = s.replace(/(^|\s)#([\w-]+)/g, (m, pre, ch) => pre + hold(`<span class="md-mention">#${ch}</span>`));

  // Block-level lines.
  const out = [];
  let quote = [];
  const flush = () => {
    if (quote.length) out.push({ h: `<blockquote class="md-quote">${quote.join("<br>")}</blockquote>`, b: true });
    quote = [];
  };
  for (const line of s.split("\n")) {
    let m;
    if ((m = line.match(/^&gt; ?(.*)$/))) {
      quote.push(inline(m[1]));
      continue;
    }
    flush();
    if (blockSlots.has(line)) out.push({ h: line, b: true });
    else if ((m = line.match(/^(#{1,3}) (.+)$/))) out.push({ h: `<div class="md-h${m[1].length}">${inline(m[2])}</div>`, b: true });
    else if ((m = line.match(/^-# (.+)$/))) out.push({ h: `<div class="md-sub">${inline(m[1])}</div>`, b: true });
    else if ((m = line.match(/^\s*[-*] (.+)$/))) out.push({ h: `<div class="md-li">${inline(m[1])}</div>`, b: true });
    else out.push({ h: inline(line), b: false });
  }
  flush();

  let html = "";
  out.forEach((item, i) => {
    if (i > 0 && !item.b && !out[i - 1].b) html += "<br>";
    html += item.h;
  });
  while (/\u0000\d+\u0000/.test(html)) html = html.replace(/\u0000(\d+)\u0000/g, (m, i) => slots[i]);
  return { html, mentionsViewer };
}

// "👍 3!, :joy: 1" -> [{emoji, count, me}]
export function parseReactions(str) {
  return String(str || "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m = p.match(/^(.+?)\s*(\d+)?\s*(!)?$/u);
      return m ? { emoji: shortcodes(m[1]), count: Number(m[2] || 1), me: !!m[3] } : null;
    })
    .filter(Boolean);
}
