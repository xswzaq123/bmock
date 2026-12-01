// PNG export and offline, frame-exact video export (frame -> canvas -> WebCodecs -> mp4/webm muxer).
// Frames are painted by the browser itself (SVG foreignObject, see captureNative) so colours, text,
// icons and shadows match the preview exactly; html2canvas is only a fallback.
/* global html2canvas */
import { renderFrame, frameWidth } from "./render.js";
import { buildTimeline, stateAt } from "./timeline.js";

const THEME_BG = { dark: "#323339", light: "#ffffff", amoled: "#000000" };
const ANIM_MS = 220;
const SFX_URL = "sfx/notification.wav";

// html2canvas (~200 KB) is fetched the first time something is exported, not on page load.
let h2cLoading = null;
function loadHtml2Canvas() {
  if (window.html2canvas) return Promise.resolve();
  h2cLoading ??= new Promise((resolve, reject) => {
    const sc = Object.assign(document.createElement("script"), {
      src: "https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js",
      onload: resolve,
      onerror: () => {
        h2cLoading = null;
        reject(new Error("Couldn't load the export library. Check your internet connection."));
      },
    });
    document.head.append(sc);
  });
  return h2cLoading;
}
async function readyToCapture() {
  await document.fonts?.ready;
}

/* ---------- native capture: the browser paints the frame, via an SVG <foreignObject> ---------- */

const dataUrlCache = new Map();
function toDataURL(url) {
  if (url.startsWith("data:")) return Promise.resolve(url);
  if (!dataUrlCache.has(url)) {
    dataUrlCache.set(
      url,
      fetch(url)
        .then((r) => r.blob())
        .then((b) => new Promise((res) => Object.assign(new FileReader(), { onload: (e) => res(e.target.result) }).readAsDataURL(b)))
        .catch(() => url),
    );
  }
  return dataUrlCache.get(url);
}
const abs = (u) => new URL(u, location.href).href;
async function inlineUrls(css, base) {
  const urls = [...new Set([...css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)].map((m) => m[2]))].filter((u) => !u.startsWith("data:"));
  const map = await Promise.all(urls.map((u) => toDataURL(new URL(u.replace(/&quot;/g, ""), base).href)));
  urls.forEach((u, i) => (css = css.split(u).join(map[i])));
  return css;
}

// The app stylesheet plus any Google Fonts in use, with every url() inlined
// (an SVG image can't load anything external).
let cssCache = null;
const cssByHref = new Map();
async function captureCss() {
  cssCache ??= fetch("index.css").then((r) => r.text());
  let css = await cssCache;
  for (const link of document.querySelectorAll('link[rel="stylesheet"][href*="fonts.googleapis.com"]')) {
    if (!cssByHref.has(link.href)) {
      cssByHref.set(
        link.href,
        fetch(link.href)
          .then((r) => r.text())
          .then((t) => inlineUrls(t, link.href))
          .catch(() => ""),
      );
    }
    css += "\n" + (await cssByHref.get(link.href));
  }
  return css;
}

/**
 * Paint `el` (laid out on screen) into a canvas at `scale`, exactly as the browser shows it.
 * Returns null if this browser refuses (then the caller falls back to html2canvas).
 */
async function captureNative(el, { scale = 1, bg = null, width, height } = {}) {
  const r = el.getBoundingClientRect();
  const w = Math.ceil(width ?? r.width);
  const h = Math.ceil(height ?? r.height);
  const clone = el.cloneNode(true);
  clone.style.margin = "0";
  await Promise.all(
    [...clone.querySelectorAll("img")].map(async (im) => {
      const src = im.getAttribute("src");
      if (src) im.setAttribute("src", await toDataURL(abs(src)));
    }),
  );
  for (const n of [clone, ...clone.querySelectorAll('[style*="url("]')]) {
    const st = n.getAttribute("style");
    if (st?.includes("url(")) n.setAttribute("style", await inlineUrls(st, location.href));
  }
  const wrap = document.createElement("div");
  wrap.style.cssText = `width:${w}px;height:${h}px;overflow:hidden;position:relative;${bg ? `background:${bg};` : ""}`;
  const style = document.createElement("style");
  style.textContent = await captureCss();
  wrap.append(style, clone);
  const xml = new XMLSerializer().serializeToString(wrap);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w} ${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">${xml}</foreignObject></svg>`;
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  try {
    await img.decode();
    const c = document.createElement("canvas");
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    c.getContext("2d").getImageData(0, 0, 1, 1); // throws if the canvas got tainted
    return c;
  } catch {
    return null;
  }
}

// Native capture first; html2canvas (fetched on demand) only if the browser can't do it.
let nativeOk = true;
async function capture(el, { scale, bg, width, height }) {
  if (nativeOk) {
    const c = await captureNative(el, { scale, bg, width, height });
    if (c) return c;
    nativeOk = false;
  }
  await loadHtml2Canvas();
  await svgsToImages(el);
  return html2canvas(el, {
    scale,
    backgroundColor: bg,
    useCORS: true,
    logging: false,
    ...(width ? { width, height, windowWidth: width, windowHeight: height } : {}),
  });
}

export function exportBgColor(s) {
  switch (s.exportBg) {
    case "transparent":
      return null;
    case "green":
      return "#00ff00";
    case "custom":
      return s.exportBgColor;
    default:
      return THEME_BG[s.theme] || THEME_BG.dark;
  }
}

function download(href, name) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}

const checkAbort = (signal) => {
  if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
};

// html2canvas mis-draws inline <svg> (it re-lays them out from their width/height attributes, so
// small icons like the user-panel mic/headphones + chevrons overlap or lose parts). Swap every SVG for an
// <img> of the same SVG at its exact laid-out size and margins, which html2canvas draws faithfully.
async function svgsToImages(root) {
  const loads = [];
  for (const el of [...root.querySelectorAll("svg")]) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    const copy = el.cloneNode(true);
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    copy.setAttribute("width", r.width);
    copy.setAttribute("height", r.height);
    const img = new Image(r.width, r.height);
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(copy.outerHTML);
    img.className = el.getAttribute("class") || "";
    img.style.cssText = `width:${r.width}px;height:${r.height}px;margin:${cs.margin};flex:none;vertical-align:${cs.verticalAlign};display:${cs.display === "inline" ? "inline-block" : cs.display};position:${cs.position};left:${cs.left};top:${cs.top};right:${cs.right};bottom:${cs.bottom}`;
    loads.push(img.decode().catch(() => {}));
    el.replaceWith(img);
  }
  await Promise.all(loads);
}

export async function exportPNG(state, stage) {
  await readyToCapture();
  const s = state.settings;
  const bg = exportBgColor(s);
  stage.innerHTML = '<div class="stage-frame"></div>';
  const frame = stage.firstChild;
  renderFrame(frame, state, { transparent: s.exportBg !== "theme" });
  const canvas = await capture(frame, { scale: Number(s.pngScale) || 3, bg });
  download(canvas.toDataURL("image/png"), "bmock.png");
}

async function pickVideoConfig(fmt, W, H, fps, wantAlpha) {
  const bitrate = Math.round(W * H * fps * 0.15);
  const base = { width: W, height: H, bitrate, framerate: fps };
  const cands =
    fmt === "mp4"
      ? ["avc1.640033", "avc1.4d0033", "avc1.42e033"].map((codec) => ({ ...base, codec, avc: { format: "avc" } }))
      : [
          ...(wantAlpha ? [{ ...base, codec: "vp09.00.10.08", alpha: "keep" }] : []),
          { ...base, codec: "vp09.00.10.08" },
          { ...base, codec: "vp8" },
        ];
  for (const c of cands) {
    try {
      const r = await VideoEncoder.isConfigSupported(c);
      if (r.supported) return r.config;
    } catch {
      /* try next */
    }
  }
  throw new Error(`This browser can't encode ${fmt.toUpperCase()} at ${W}x${H}.`);
}

// Notification sounds mixed offline at each message's appear time, then encoded.
async function encodeAudio(tl, fmt) {
  const sampleRate = 48000;
  const config = { codec: fmt === "mp4" ? "mp4a.40.2" : "opus", sampleRate, numberOfChannels: 2, bitrate: 128000 };
  try {
    if (!("AudioEncoder" in window) || !(await AudioEncoder.isConfigSupported(config)).supported) return null;
  } catch {
    return null;
  }
  const len = Math.ceil((tl.duration / 1000) * sampleRate);
  const oc = new OfflineAudioContext(2, len, sampleRate);
  const sfx = await oc.decodeAudioData(await (await fetch(SFX_URL)).arrayBuffer());
  for (const e of tl.events) {
    const src = oc.createBufferSource();
    src.buffer = sfx;
    src.connect(oc.destination);
    src.start(e.appear / 1000);
  }
  const buf = await oc.startRendering();

  const chunks = [];
  let err = null;
  const enc = new AudioEncoder({ output: (c, m) => chunks.push([c, m]), error: (e) => (err = e) });
  enc.configure(config);
  const l = buf.getChannelData(0);
  const r = buf.getChannelData(1);
  const N = 1024;
  for (let off = 0; off < buf.length; off += N) {
    const n = Math.min(N, buf.length - off);
    const data = new Float32Array(n * 2);
    data.set(l.subarray(off, off + n), 0);
    data.set(r.subarray(off, off + n), n);
    const ad = new AudioData({
      format: "f32-planar",
      sampleRate,
      numberOfFrames: n,
      numberOfChannels: 2,
      timestamp: Math.round((off / sampleRate) * 1e6),
      data,
    });
    enc.encode(ad);
    ad.close();
  }
  await enc.flush();
  enc.close();
  if (err) return null;
  return { chunks, sampleRate };
}

/**
 * Renders the playback timeline frame by frame (not real time), so timing is exact at any resolution.
 * Transparent WebM falls back to real-time MediaRecorder capture when WebCodecs can't encode alpha.
 * @returns {Promise<string[]>} warnings to show the user
 */
export async function exportVideo(state, stage, { onProgress, signal } = {}) {
  if (!("VideoEncoder" in window)) {
    throw new Error("This browser lacks WebCodecs video encoding. Use a recent Chrome, Edge or Firefox.");
  }
  await readyToCapture();
  const warnings = [];
  const s = state.settings;
  const [W, H] = s.videoSize.split("x").map(Number);
  const fps = Number(s.fps) || 30;
  const fmt = s.videoFormat === "webm" ? "webm" : "mp4";
  // CSS-px viewport so text size is the same at 1080p and 4K: zoom 2 => 1080 short side shows 540 css px.
  const scale = (Math.min(W, H) / 1080) * (Number(s.videoZoom) || 2);
  const cssW = Math.round(W / scale);
  const cssH = Math.round(H / scale);

  let bg = exportBgColor(s);
  if (!bg && fmt === "mp4") {
    bg = THEME_BG[s.theme];
    // MP4 has no alpha channel: quietly use the theme colour (the option is labelled for this).
  }
  const vcfg = await pickVideoConfig(fmt, W, H, fps, !bg);
  const realtimeAlpha =
    !bg &&
    vcfg.alpha !== "keep" &&
    typeof MediaRecorder !== "undefined" &&
    MediaRecorder.isTypeSupported("video/webm;codecs=vp8");
  if (!bg && vcfg.alpha !== "keep" && !realtimeAlpha) {
    bg = THEME_BG[s.theme];
    warnings.push("This browser can't encode transparent WebM, so the theme background was used.");
  }

  const tl = buildTimeline(state);
  const totalFrames = Math.max(1, Math.ceil((tl.duration / 1000) * fps));

  // Stage: video-sized viewport with the chat column centered inside.
  stage.innerHTML = '<div class="stage-frame"></div>';
  stage.style.width = `${cssW}px`;
  stage.style.height = `${cssH}px`;
  const frameEl = stage.firstChild;
  const frameW = Math.min(cssW, frameWidth(s));

  // Rendered states keyed by what's visible. Offline encoding visits frames in order, so a small LRU is
  // enough; real-time capture needs everything pre-rendered.
  const cache = new Map();
  const cacheLimit = realtimeAlpha ? Infinity : 8;
  async function snap(st) {
    const key = `${st.count}|${st.typing ?? ""}|${st.typing ? st.phase : ""}`;
    if (cache.has(key)) {
      const v = cache.get(key);
      cache.delete(key);
      cache.set(key, v);
      return v;
    }
    renderFrame(frameEl, state, {
      count: st.count,
      typingUserId: st.typing,
      phase: st.phase,
      transparent: s.exportBg !== "theme",
      size: { w: frameW, h: cssH },
    });
    const c = await capture(stage, { scale, bg: null, width: cssW, height: cssH });
    cache.set(key, c);
    if (cache.size > cacheLimit) cache.delete(cache.keys().next().value);
    return c;
  }

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { alpha: !bg });

  async function drawAt(t) {
    const st = stateAt(tl, t);
    const cur = await snap(st);
    const p = (t - st.lastAppear) / ANIM_MS;
    const before = p >= 0 && p < 1 ? await snap(stateAt(tl, st.lastAppear - 1)) : null;
    ctx.clearRect(0, 0, W, H);
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
    }
    if (before) {
      const e = 1 - Math.pow(1 - p, 3);
      ctx.globalAlpha = 1 - e;
      ctx.drawImage(before, 0, 0, W, H);
      ctx.globalAlpha = e;
      ctx.drawImage(cur, 0, (1 - e) * 10 * scale, W, H);
      ctx.globalAlpha = 1;
    } else {
      ctx.drawImage(cur, 0, 0, W, H);
    }
  }

  if (realtimeAlpha) {
    for (let f = 0; f < totalFrames; f++) {
      checkAbort(signal);
      await drawAt((f / fps) * 1000); // fills the cache
      if (f % 5 === 0) onProgress?.(f / totalFrames / 2, `Pre-rendering frame ${f + 1} / ${totalFrames}`);
    }
    await recordRealtime({ canvas, drawAt, tl, fps, W, H, sound: s.sound, onProgress, signal });
    return warnings;
  }

  onProgress?.(0, "Preparing audio…");
  const audio = s.sound && tl.events.length ? await encodeAudio(tl, fmt) : null;
  if (s.sound && tl.events.length && !audio) warnings.push("Audio encoding isn't supported here, so the video is silent.");
  checkAbort(signal);

  onProgress?.(0, "Loading encoder…");
  const mux =
    fmt === "mp4"
      ? await import("https://cdn.jsdelivr.net/npm/mp4-muxer@5/+esm")
      : await import("https://cdn.jsdelivr.net/npm/webm-muxer@5/+esm");
  const target = new mux.ArrayBufferTarget();
  const muxer = new mux.Muxer(
    fmt === "mp4"
      ? {
          target,
          fastStart: "in-memory",
          firstTimestampBehavior: "offset",
          video: { codec: "avc", width: W, height: H, frameRate: fps },
          audio: audio ? { codec: "aac", sampleRate: audio.sampleRate, numberOfChannels: 2 } : undefined,
        }
      : {
          target,
          firstTimestampBehavior: "offset",
          video: {
            codec: vcfg.codec.startsWith("vp8") ? "V_VP8" : "V_VP9",
            width: W,
            height: H,
            frameRate: fps,
            alpha: vcfg.alpha === "keep",
          },
          audio: audio ? { codec: "A_OPUS", sampleRate: audio.sampleRate, numberOfChannels: 2 } : undefined,
        },
  );

  // Interleave audio chunks by timestamp as video chunks arrive.
  let ai = 0;
  const pushAudioUpTo = (ts) => {
    while (audio && ai < audio.chunks.length && audio.chunks[ai][0].timestamp <= ts) {
      muxer.addAudioChunk(...audio.chunks[ai++]);
    }
  };
  let encErr = null;
  const enc = new VideoEncoder({
    output: (chunk, meta) => {
      pushAudioUpTo(chunk.timestamp);
      muxer.addVideoChunk(chunk, meta);
    },
    error: (e) => (encErr = e),
  });
  enc.configure(vcfg);

  for (let f = 0; f < totalFrames; f++) {
    checkAbort(signal);
    if (encErr) throw encErr;
    await drawAt((f / fps) * 1000);
    const vf = new VideoFrame(canvas, { timestamp: Math.round((f * 1e6) / fps), duration: Math.round(1e6 / fps) });
    enc.encode(vf, { keyFrame: f % (fps * 2) === 0 });
    vf.close();
    if (enc.encodeQueueSize > 6) await new Promise((r) => enc.addEventListener("dequeue", r, { once: true }));
    if (f % 5 === 0) onProgress?.(f / totalFrames, `Rendering frame ${f + 1} / ${totalFrames}`);
  }

  onProgress?.(1, "Finalizing…");
  await enc.flush();
  enc.close();
  if (encErr) throw encErr;
  pushAudioUpTo(Infinity);
  muxer.finalize();

  downloadBlob(new Blob([target.buffer], { type: fmt === "mp4" ? "video/mp4" : "video/webm" }), `bmock.${fmt}`);
  return warnings;
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  download(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Real-time capture (Chromium's MediaRecorder keeps alpha with VP8). Frames must already be cached by drawAt.
async function recordRealtime({ canvas, drawAt, tl, fps, W, H, sound, onProgress, signal }) {
  const stream = canvas.captureStream(fps);
  let ac = null;
  let scheduleSfx = null;
  if (sound && tl.events.length) {
    ac = new AudioContext();
    const sfx = await ac.decodeAudioData(await (await fetch(SFX_URL)).arrayBuffer());
    const dest = ac.createMediaStreamDestination();
    stream.addTrack(dest.stream.getAudioTracks()[0]);
    scheduleSfx = (t0) => {
      for (const e of tl.events) {
        const src = ac.createBufferSource();
        src.buffer = sfx;
        src.connect(dest);
        src.start(t0 + e.appear / 1000);
      }
    };
  }
  const mimeType = ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp8"].find((m) => MediaRecorder.isTypeSupported(m));
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: Math.round(W * H * fps * 0.15) });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (recorder.onstop = r));

  await drawAt(0);
  recorder.start(250);
  const t0 = performance.now();
  scheduleSfx?.(ac.currentTime);
  let aborted = false;
  await new Promise((resolve) => {
    const tick = async () => {
      const t = performance.now() - t0;
      if (signal?.aborted) aborted = true;
      if (aborted || t >= tl.duration + 300) return resolve();
      await drawAt(t);
      onProgress?.(0.5 + t / tl.duration / 2, "Recording in real time (keep this tab visible)…");
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  recorder.stop();
  await stopped;
  stream.getTracks().forEach((t) => t.stop());
  ac?.close();
  if (aborted) throw new DOMException("Cancelled", "AbortError");
  downloadBlob(new Blob(chunks, { type: "video/webm" }), "bmock.webm");
}
