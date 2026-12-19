// wait-for-human-click: highlight one control in an existing Chrome tab and wait.
// The marker is a click-through popover; page activation belongs to the user.
import fs from "node:fs";

const argv = process.argv.slice(2);
const flag = k => argv.includes("--" + k);
const opt = (k, fallback) => {
  const i = argv.indexOf("--" + k);
  return i < 0 ? fallback : argv[i + 1];
};
const HELP = [
  "wait-for-human-click | Node.js 22+ | one existing local Chrome tab",
  'node wait-for-human-click.mjs (--tab <title-or-URL-substring> | --target <targetId>)',
  '  (--text <button-text> | --sel <CSS> | --steps <steps.json>)',
  '  [--done click|url:<substring-or-glob>|text:<page-text>]',
  '  [--port <port> | --ws <ws://127.0.0.1:port/devtools/browser/id>]',
  '  [--timeout <seconds>] [--find <seconds>] [--log <path>]',
  'node wait-for-human-click.mjs --selftest   Check helpers offline; never opens a connection.',
  'node wait-for-human-click.mjs --help',
  'Defaults: port 9222, timeout 600 s, find 20 s, done click, no log file.',
  'Example: node wait-for-human-click.mjs --tab demo --text "Approve"',
  'Steps file: [{"text":"Continue","done":"click"},{"sel":"#finish","done":"text:Done"}]',
  'Exit: 0 done, 1 control/steps invalid or ambiguous, 2 tab closed,',
  '      3 timed out/stopped, 5 tab selection/attach failed, 9 connection/setup failed.'
].join("\n");
if (flag("help")) { console.log(HELP); process.exit(0); }

const PORT = opt("port", "9222"), TIMEOUT = Number(opt("timeout", "600")), FIND = Number(opt("find", "20"));
const RUN = Math.random().toString(36).slice(2, 10), t0 = Date.now(), LOG = opt("log");
function browserEndpoint(raw) {
  // Restrict the literal authority as well as the parsed host: no aliases,
  // credentials, alternate IP encodings, paths to page targets, or upgrades.
  if (typeof raw !== "string" || !/^ws:\/\/127\.0\.0\.1(?::[0-9]{1,5})?\/devtools\/browser\/[A-Za-z0-9._~-]+$/.test(raw))
    throw new Error("Expected a browser WebSocket on 127.0.0.1");
  const u = new URL(raw);
  if (u.protocol !== "ws:" || u.hostname !== "127.0.0.1" || u.username || u.password || u.search || u.hash ||
      !/^\/devtools\/browser\/[A-Za-z0-9._~-]+$/.test(u.pathname) || u.port === "0") throw new Error("Invalid browser endpoint");
  return u.href;
}
function matchesUrl(pattern, value) {
  if (!pattern.includes("*")) return value.includes(pattern);
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("^" + pattern.split("*").map(esc).join(".*") + "$").test(value);
}
const keyMask = s => s
  .replace(/\b(GOCSPX-|AIza|sk-|ghp_|gho_|xox[abp]-|ya29\.)[A-Za-z0-9_\-.]+/g, "$1***")
  .replace(/\b(Bearer)\s+[^\s,;"']+/gi, "$1 ***")
  .replace(/\b((?:access[_-]?token|refresh[_-]?token|client[_-]?secret|api[_-]?key|password|token|code)\s*[=:]\s*["']?)[^&\s,"';\]]+/gi, "$1***")
  .replace(/[A-Za-z0-9_-]{24,}/g, m => /\d/.test(m) && /[A-Za-z]/.test(m) ? "***" : m);
function safeUrl(raw) {
  try {
    const u = new URL(raw);
    if (!["http:", "https:", "file:"].includes(u.protocol)) return u.protocol + "[redacted]";
    u.username = ""; u.password = ""; u.search = ""; u.hash = "";
    return keyMask(u.href);
  } catch { return "[redacted URL]"; }
}
function safeString(s) {
  if (s.startsWith("url:")) s = "url:" + s.slice(4).split(/[?#]/, 1)[0];
  return keyMask(s.replace(/(?:https?|wss?|file):\/\/[^\s"'<>]+/gi, safeUrl));
}
function scrub(value, key) {
  if (Array.isArray(value)) return value.map(v => scrub(v));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v, k)]));
  if (typeof value !== "string") return value;
  // Browser target IDs are protocol identifiers, not captured page text.
  if ((key === "targetId" || key === "id") && /^[A-Fa-f0-9]{32}$/.test(value)) return value;
  return key === "url" ? safeUrl(value) : safeString(value);
}
let warnedLog = false;
const out = o => {
  const s = JSON.stringify({ at: new Date().toISOString(), ms: Date.now() - t0, run: RUN, ...scrub(o) });
  console.log(s);
  if (LOG) try { fs.appendFileSync(LOG, s + "\n"); } catch {
    if (!warnedLog) { warnedLog = true; console.error("Could not append to the requested log file."); }
  }
};
const stopEarly = (code, why, more = {}) => { out({ev:"end", code, why, ...more}); process.exit(code); };

if (flag("selftest")) {
  let rejectsRemote = false;
  try { browserEndpoint("ws://example.invalid/devtools/browser/test"); } catch { rejectsRemote = true; }
  const masked = scrub({spec:{text:"token=private"}, hits:[{title:"https://x.invalid/?secret"}], url:"https://x.invalid/#secret"});
  const ok = rejectsRemote && !!browserEndpoint("ws://127.0.0.1:9222/devtools/browser/test") &&
    matchesUrl("*/done", "https://x.invalid/done") && !matchesUrl("*/done", "https://x.invalid/begin") &&
    masked.spec.text === "token=***" && masked.hits[0].title === "https://x.invalid/" && masked.url === "https://x.invalid/";
  stopEarly(ok ? 0 : 9, ok ? "offline self-test passed" : "offline self-test failed");
}
let steps;
try {
  const raw = flag("steps") ? JSON.parse(fs.readFileSync(opt("steps"), "utf8"))
    : [{ sel: opt("sel"), text: opt("text"), done: opt("done", "click") }];
  if (!Array.isArray(raw) || !raw.length) throw new Error();
  steps = raw.map(({sel, text, done}) => {
    if ((typeof sel === "string" && !!sel) === (typeof text === "string" && !!text) ||
        (sel !== undefined && (typeof sel !== "string" || !sel)) || (text !== undefined && (typeof text !== "string" || !text)) ||
        (done !== undefined && (typeof done !== "string" || !/^(?:click|(?:url|text):[\s\S]+)$/.test(done)))) throw new Error();
    return {sel, text, done};
  });
} catch { stopEarly(1, "invalid control or steps; see --help"); }
if (![TIMEOUT, FIND].every(v => Number.isFinite(v) && v >= 0 && v <= 2147468)) stopEarly(3, "invalid timeout");
if (!opt("target") && !opt("tab")) stopEarly(5, "tab not unique", {hits:[]});


let ws, id = 0; const pend = new Map(), handlers = [];
let ending = false;
const send = (method, params = {}, sessionId) => new Promise((r, j) => {
  const i = ++id; const to = setTimeout(() => { pend.delete(i); j(new Error("cmd timeout " + method)); }, 10000);
  pend.set(i, { r: (x) => { clearTimeout(to); r(x); }, j: (e) => { clearTimeout(to); j(e); } });
  ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
});

// Discover the local browser endpoint unless supplied. Tab discovery always
// uses the browser WebSocket, never an HTTP list of pages.
let targetId = opt("target");
try {
  let endpoint;
  if (flag("ws")) endpoint = browserEndpoint(opt("ws"));
  else {
    if (!/^[0-9]{1,5}$/.test(PORT) || +PORT < 1 || +PORT > 65535) throw new Error();
    const r = await fetch("http://127.0.0.1:" + PORT + "/json/version", {
      redirect: "error", signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) throw new Error();
    endpoint = browserEndpoint((await r.json()).webSocketDebuggerUrl);
  }
  ws = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("connection timeout")), 10000);
    ws.onopen = () => { clearTimeout(timer); resolve(); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error("connection failed")); };
  });
} catch { stopEarly(9, "could not connect to the local browser; check --port or --ws"); }


ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.j(new Error(JSON.stringify(m.error))) : p.r(m.result); }
  else if (m.method) for (const h of handlers) Promise.resolve(h(m)).catch(() => { if (!ending) finish(9, {why:"browser event failed"}); });
};
ws.onclose = () => { if (!ending) stopEarly(9, "chrome gone"); };

if (!targetId) {
  let list;
  try { ({targetInfos: list} = await send("Target.getTargets")); if (!Array.isArray(list)) throw new Error(); }
  catch { stopEarly(9, "could not list browser targets"); }
  const q = opt("tab");
  const hits = list.filter(t => t.type === "page" && q && (t.title.includes(q) || t.url.includes(q)));
  if (hits.length !== 1) stopEarly(5, "tab not unique", {hits:hits.map(t => ({id:t.targetId, title:t.title.slice(0,60)}))});
  targetId = hits[0].targetId;
}


const sessions = new Set(); // The selected page and its out-of-process child frames.
const ctxs = new Map(); // Isolated execution contexts across those sessions.
let root, stepIdx = 0, state = "arming", scriptIds = [], marked = null, findTimer = null, baseline = null;
const W = () => `wfhc_${RUN}_${stepIdx}`, B = () => `__cb_${RUN}_${stepIdx}`;
const step = () => steps[stepIdx];

const source = (s, bind, n) => `(() => {
  const g = globalThis, KEY = ${JSON.stringify(bind)}; if (g[KEY + "_o"]) return;
  const SPEC = ${JSON.stringify({ sel: s.sel || null, text: s.text || null, doneText: (s.done || "").startsWith("text:") ? s.done.slice(5) : null })}, STEP = ${n};
  const vis = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  const txt = (e) => (e.innerText || e.value || e.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ");
  const find = () => {
    if (SPEC.sel) return [...document.querySelectorAll(SPEC.sel)].filter(vis);
    const c = [...document.querySelectorAll("button,a,input[type=submit],input[type=button],[role=button],[role=link],[role=tab],[role=menuitem],summary,label")].filter(vis);
    const ex = c.filter((e) => txt(e) === SPEC.text); return ex.length ? ex : c.filter((e) => txt(e).includes(SPEC.text));
  };
  let target = null, mo = null, deb = 0, host = null, box = null, raf = 0;
  const draw = () => { raf = 0; if (!box) return;
    if (!target || !target.isConnected) { box.style.display = "none"; tell({ t: "changed" }); return; }
    const r = target.getBoundingClientRect(), p = 6;
    Object.assign(box.style, { display: "block", left: (r.left - p) + "px", top: (r.top - p) + "px", width: (r.width + p * 2) + "px", height: (r.height + p * 2) + "px" });
    raf = requestAnimationFrame(draw); };
  const mark = () => { if (!target) return false;
    if (!host) {
      host = document.createElement("div"); host.setAttribute("popover", "manual");
      host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;overflow:visible!important;pointer-events:none!important;z-index:2147483647!important;display:block!important";
      const sr = host.attachShadow({ mode: "closed" });
      box = document.createElement("div");
      box.style.cssText = "position:fixed;box-sizing:border-box;border:5px solid #e60000;border-radius:8px;box-shadow:0 0 0 3px #fff,0 0 14px 5px rgba(230,0,0,.75);pointer-events:none;display:none";
      sr.appendChild(box);
      try { box.animate([{ opacity: 1 }, { opacity: 0.35 }, { opacity: 1 }], { duration: 1200, iterations: Infinity }); } catch {}
      document.documentElement.appendChild(host);
    }
    try { if (host.matches(":popover-open")) host.hidePopover(); host.showPopover(); } catch {} // Re-raise the marker above later popovers.
    if (!raf) raf = requestAnimationFrame(draw); return true; };
  const unmark = () => { cancelAnimationFrame(raf); raf = 0; if (box) box.style.display = "none"; try { host?.hidePopover(); } catch {} };
  const tell = (o) => { try { g[KEY](JSON.stringify({ step: STEP, url: location.href.slice(0, 160), ...o })); } catch {} };
  const onClick = (e) => {
    if (!target || !e.isTrusted) return;
    const p = e.composedPath ? e.composedPath() : [];
    if (p.includes(target) || target.contains(e.target)) tell({ t: "press", text: txt(target).slice(0, 80) });
  };
  document.addEventListener("click", onClick, true);
  const start = () => { mo = new MutationObserver(() => { clearTimeout(deb); deb = setTimeout(() => tell({ t: "changed" }), 300); });
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: !!SPEC.doneText }); tell({ t: "ready" }); };
  if (document.documentElement) start(); else document.addEventListener("DOMContentLoaded", start);
  g[KEY + "_o"] = {
    count: () => find().length,
    pick: () => { const l = find(); target = l.length === 1 ? l[0] : null;
      if (target) { const r = target.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) target.scrollIntoView({ block: "center" }); }
      return target; },
    hasText: () => !!SPEC.doneText && (document.body?.innerText || "").includes(SPEC.doneText),
    mark, unmark,
    cleanup: () => { document.removeEventListener("click", onClick, true); document.removeEventListener("DOMContentLoaded", start); mo?.disconnect(); clearTimeout(deb); unmark(); host?.remove(); host = box = null; target = null; delete g[KEY + "_o"]; },
  };
})();`;

const ev = (sessionId, contextId, expr, byValue = true) =>
  send("Runtime.evaluate", { expression: expr, contextId, returnByValue: byValue }, sessionId).then((r) => r.result).catch(() => null);

async function arm(sessionId) {
  await send("Runtime.addBinding", { name: B(), executionContextName: W() }, sessionId);
  const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: source(step(), B(), stepIdx), worldName: W(), runImmediately: true }, sessionId);
  scriptIds.push({ sessionId, identifier });
}
async function disarm() {
  for (const c of ctxs.values()) await ev(c.sessionId, c.contextId, `globalThis[${JSON.stringify(B() + "_o")}]?.cleanup()`);
  for (const s of sessions) { await send("Overlay.hideHighlight", {}, s).catch(() => {}); await send("Runtime.removeBinding", { name: B() }, s).catch(() => {}); }
  for (const x of scriptIds) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: x.identifier }, x.sessionId).catch(() => {});
  scriptIds = []; ctxs.clear(); marked = null;
}
async function setup(sessionId) {
  sessions.add(sessionId);
  await send("Runtime.enable", {}, sessionId);
  await send("Page.enable", {}, sessionId).catch(() => {});
  await send("DOM.enable", {}, sessionId).catch(() => {});
  await send("Overlay.enable", {}, sessionId).catch(() => {});
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId).catch(() => {});
  await arm(sessionId);
}

let recountTail = Promise.resolve();
function recount() {
  const n = stepIdx;
  const work = recountTail.then(() => n === stepIdx && !ending ? doRecount(n) : undefined);
  recountTail = work.catch(() => {}); return work;
}
async function doRecount(n) {
  if (state !== "finding" && state !== "marked") return;
  let total = 0, at = null;
  for (const c of ctxs.values()) {
    const r = await ev(c.sessionId, c.contextId, `globalThis[${JSON.stringify(B() + "_o")}]?.count() ?? 0`);
    const n = r?.value || 0; total += n; if (n === 1) at = c;
  }
  if (ending || n !== stepIdx || !["finding", "marked"].includes(state)) return;
  if (total === 1 && at) {
    const r = await ev(at.sessionId, at.contextId, `globalThis[${JSON.stringify(B() + "_o")}].pick()`, false);
    if (ending || n !== stepIdx || !["finding", "marked"].includes(state)) return;
    if (r?.objectId) {
      if (marked?.sessionId !== at.sessionId) { for (const s of sessions) if (s !== at.sessionId) await send("Overlay.hideHighlight", {}, s).catch(() => {}); }
      for (const c of ctxs.values()) if (c !== at) await ev(c.sessionId, c.contextId, `globalThis[${JSON.stringify(B() + "_o")}]?.unmark()`);
      const drew = await ev(at.sessionId, at.contextId, `globalThis[${JSON.stringify(B() + "_o")}]?.mark() ?? false`);
      if (state !== "marked" && !drew?.value) out({ ev: "frame-failed", step: stepIdx });
      await send("Overlay.highlightNode", { objectId: r.objectId, highlightConfig: {
        showInfo: false, borderColor: { r: 230, g: 0, b: 0, a: 1 }, contentColor: { r: 255, g: 0, b: 0, a: 0.10 },
        paddingColor: { r: 230, g: 0, b: 0, a: 0.35 }, marginColor: { r: 230, g: 0, b: 0, a: 0.6 } } }, at.sessionId).catch(() => {});
      if (ending || n !== stepIdx || !["finding", "marked"].includes(state)) return;
      if (state !== "marked") { state = "marked"; clearTimeout(findTimer); out({ ev: "marked", step: stepIdx, of: steps.length, spec: step() }); }
      marked = at;
    }
  } else if (state === "marked") { // The control disappeared or became ambiguous.
    await unmarkAll();
    if (ending || n !== stepIdx || state !== "marked") return;
    state = "finding"; marked = null; out({ ev: "unmarked", step: stepIdx, total }); armFindTimer();
  }
  if (state === "finding") lastTotal = total;
}
let lastTotal = 0;
async function unmarkAll() {
  for (const s of sessions) await send("Overlay.hideHighlight", {}, s).catch(() => {});
  for (const c of ctxs.values()) await ev(c.sessionId, c.contextId, `globalThis[${JSON.stringify(B() + "_o")}]?.unmark()`);
}
function armFindTimer() { clearTimeout(findTimer); findTimer = setTimeout(() => { if (state === "finding") finish(1, { why: "button not unique", total: lastTotal }); }, FIND * 1000); }

async function doneReached() {
  const d = step().done || "click";
  if (d.startsWith("url:")) {
    const pat = d.slice(4);
    const { targetInfo } = await send("Target.getTargetInfo", { targetId });
    return matchesUrl(pat, targetInfo.url);
  }
  if (d.startsWith("text:")) { for (const c of ctxs.values()) { const r = await ev(c.sessionId, c.contextId, `globalThis[${JSON.stringify(B() + "_o")}]?.hasText() ?? false`); if (r?.value) return true; } }
  return false;
}

async function check(via) {
  if (ending || state === "done-step" || state === "arming") return;
  const n = stepIdx, d = step().done || "click";
  if (d === "click") return;
  if (await doneReached()) {
    if (n !== stepIdx || ending || state === "arming" || state === "done-step") return;
    if (baseline === true && state !== "waitdone") return;
    await nextStep(via, n);
  }
}
async function nextStep(via, n) {
  if (n !== stepIdx || ending || state === "done-step" || state === "arming") return;
  state = "done-step"; out({ev:"step-done", step:stepIdx, via});
  clearTimeout(findTimer);
  await disarm();
  if (ending) return;
  if (++stepIdx >= steps.length) return finish(0, {why:"done"});
  state = "arming"; baseline = null;
  for (const s of sessions) await arm(s);
  baseline = await doneReached().catch(() => false);
  if (ending) return;
  state = "finding"; armFindTimer(); await recount();
}


async function finish(code, info) {
  if (ending) return; ending = true;
  clearTimeout(findTimer);
  await disarm().catch(() => {});
  out({ ev: "end", code, step: stepIdx, ...info });
  try { ws.close(); } catch {}
  process.exit(code);
}

// Register event handlers before instrumenting the selected tab.
handlers.push(async (m) => {
  const s = m.sessionId, p = m.params || {};
  if (m.method === "Runtime.executionContextCreated" && p.context.name?.startsWith(`wfhc_${RUN}_`)) {
    if (p.context.name === W()) ctxs.set(`${s}|${p.context.id}`, { sessionId: s, contextId: p.context.id });
  } else if (m.method === "Runtime.executionContextDestroyed") ctxs.delete(`${s}|${p.executionContextId}`);
  else if (m.method === "Runtime.executionContextsCleared") { for (const k of [...ctxs.keys()]) if (k.startsWith(s + "|")) ctxs.delete(k); }
  else if (m.method === "Runtime.bindingCalled" && p.name === B()) {
    const msg = JSON.parse(p.payload);
    if (msg.step !== stepIdx || ending) return;
    if (msg.t === "press" && state === "marked" && marked?.sessionId === s && marked?.contextId === p.executionContextId) {
      out({ ev: "pressed", step: stepIdx, text: msg.text, url: msg.url });
      if ((step().done || "click") === "click") return nextStep("press", stepIdx);
      state = "waitdone"; await unmarkAll();
      return check("press");
    }
    if (state === "waitdone" || state === "marked" || state === "finding") await check(msg.t);
    if (state === "finding" || state === "marked") await recount();
  } else if (m.method === "Target.attachedToTarget" && p.targetInfo?.type === "iframe") {
    await setup(p.sessionId).catch(() => {});
  } else if ((m.method === "Page.frameNavigated" && !p.frame?.parentId) || m.method === "Page.navigatedWithinDocument") {
    if (s === root) await check("nav");
  } else if (m.method === "Target.detachedFromTarget" && p.sessionId === root) {
    finish(2, { why: "tab closed or discarded" });
  }
});

try {
  ({ sessionId: root } = await send("Target.attachToTarget", { targetId, flatten: true }));
  await setup(root);
} catch { await finish(5, {why:"attach failed"}); }
baseline = await doneReached().catch(() => false);
state = "finding";
out({ ev: "armed", targetId, steps: steps.length, timeout: TIMEOUT });
armFindTimer();
await recount();
setTimeout(() => finish(3, { why: "timeout" }), TIMEOUT * 1000);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => finish(3, { why: "stopped: " + sig }));
setTimeout(() => process.exit(3), (TIMEOUT + 15) * 1000).unref();
