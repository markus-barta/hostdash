#!/usr/bin/env node
// HOSTD-93: run the shipped loaders and evidence code with fixture responses only.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";
import vm from "node:vm";
import { EventEmitter } from "node:events";
import { cut, marked, stringsOf } from "./page-source.mjs";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const configSource = await readFile(new URL("../hosts/csb1/config.js", import.meta.url), "utf8");
const config = vm.runInNewContext(`${configSource}\nwindow.HOSTDASH_CONFIG`, { window: {} });
const loader = html.slice(html.indexOf("const FALLBACK_CONFIG ="), html.indexOf("// ── ACCENT:"));
const statusReader = html.slice(html.indexOf("const STATUS_URL ="), html.indexOf("function fmtAge("));
const translations = stringsOf(html).value;
let checks = 0;
const eq = (actual, expected, label) => { assert.equal(actual, expected, label); checks++; };
const artifact = { schema: "inspr.hostdash.status.v1", generated: Date.now() / 1000, containers: { pharosd: { running: true } } };
const manifest = { schema: "inspr.hostdash.config.v1", version: 1, slug: config.slug, host: config.host, wings: config.wings, services: config.services };

function fixture(modes = {}, fallback = null, manifestUrl = undefined) {
  const calls = [];
  const sandbox = {
    window: { HOSTDASH_CONFIG: fallback, HOSTDASH_MANIFEST_URL: manifestUrl, location: new URL("https://board.test/") }, URL, crypto: webcrypto,
    document: { querySelector: () => ({ src: "https://board.test/config.js?v=fixture" }) },
    AbortController, setTimeout, clearTimeout, console: { warn() {} },
    fetch: async (url, options) => {
      calls.push({ url, options });
      const file = String(url).split("/").pop().split("?")[0];
      const mode = modes[file] || "404";
      eq(options.redirect, "manual", `${file} uses manual redirects`);
      eq(options.cache, "no-store", `${file} bypasses cached responses`);
      if (mode === "network") throw new TypeError("fixture network error");
      if (mode === "redirect") return { ok: false, status: 0, type: "opaqueredirect", json() { throw Error("redirect body read"); } };
      if (["404", "502", "opaque", "basic302"].includes(mode)) return { ok: false, status: mode === "404" ? 404 : mode === "502" ? 502 : mode === "basic302" ? 302 : 0, type: mode === "opaque" ? "opaque" : "basic" };
      return { ok: true, status: 200, type: "basic", json: async () => {
        if (mode === "invalid") throw new SyntaxError("fixture invalid JSON");
        return mode === "invalid-schema" ? {} : file === "manifest.json" ? manifest : artifact;
      } };
    },
  };
  vm.runInNewContext(`${marked(html, "evidence-core")}\n${loader}\n${statusReader}\nthis.api = { loadHostdashConfig, loadManifestConfig, readHostStatus, signInUrl, blocked: () => signInBlocked, core: EvidenceCore };`, sandbox);
  return { ...sandbox.api, calls };
}

for (const file of ["config.js", "manifest.json"]) {
  for (const mode of ["redirect", "404", "network", "invalid", "opaque", "basic302", "invalid-schema"]) {
    const f = fixture({ [file]: mode });
    await assert.rejects(f.loadHostdashConfig(), error => {
      eq(error.signInExpired === true, mode === "redirect", `${file} ${mode} classification`);
      if (mode !== "redirect") eq(error.message, "HostDash config.js is missing and no valid manifest.json is available", "ordinary diagnostic preserved");
      return true;
    });
    checks++;
  }
}
eq((await fixture({ "manifest.json": "valid" }).loadHostdashConfig()).__source, "manifest-json", "valid manifest loads");
const redirectedManifestModes = { "manifest.json": "redirect", "status.json": "404" };
const redirectedManifest = fixture(redirectedManifestModes, config);
eq((await redirectedManifest.loadHostdashConfig()).__source, "config-js", "loaded config can still start while status is checked");
eq((await redirectedManifest.readHostStatus()).key, "noArtifact", "a basic 404 clears a prior manifest redirect");
redirectedManifestModes["status.json"] = "valid";
eq((await redirectedManifest.readHostStatus()).state, "live", "valid status clears manifest redirect");
const foreign = fixture({ "manifest.json": "redirect" }, null, "https://foreign.test/manifest.json");
// An opaque redirect from an overridden cross-origin URL is not same-origin evidence.
await assert.rejects(foreign.loadHostdashConfig(), error => !error.signInExpired);
checks++;

for (const mode of ["redirect", "404", "network", "invalid", "opaque", "basic302", "invalid-schema"]) {
  const modes = { "status.json": mode };
  const f = fixture(modes);
  const verdict = await f.readHostStatus();
  eq(verdict.key, mode === "redirect" ? "signInExpired" : ["404", "opaque", "basic302"].includes(mode) ? "noArtifact" : ["network", "invalid"].includes(mode) ? "probesOnly" : "unknownSchema", `status ${mode} classification`);
}
const modes = { "status.json": "valid" };
const recovery = fixture(modes);
eq((await recovery.readHostStatus()).state, "live", "initial host evidence");
modes["status.json"] = "network";
eq((await recovery.readHostStatus()).retained, true, "ordinary transient read retains host evidence");
modes["status.json"] = "redirect";
eq((await recovery.readHostStatus()).key, "signInExpired", "redirect discards retained host evidence");
modes["status.json"] = "network";
eq((await recovery.readHostStatus()).state, "none", "discarded host evidence cannot reappear");
eq((await recovery.readHostStatus()).key, "signInExpired", "a network error cannot clear confirmed sign-in expiry");
modes["status.json"] = "valid";
eq((await recovery.readHostStatus()).state, "live", "next successful read recovers automatically");

// Both JSON loaders clear expiry on headers that prove access, before parsing.
// Exercise every sequence with and without a previously vouched host artifact.
for (const file of ["status.json", "manifest.json"]) {
  for (const hostTruth of [false, true]) {
    for (const sequence of [["404"], ["invalid"], ["502", "valid"], ["network"]]) {
      const modes = { "status.json": "valid", "manifest.json": "valid" };
      const f = fixture(modes, config);
      if (hostTruth) eq((await f.readHostStatus()).state, "live", "sequence begins with host truth");
      const read = () => file === "status.json" ? f.readHostStatus() : f.loadManifestConfig();
      modes[file] = "redirect";
      await read();
      eq(f.blocked(), true, `${file} redirect blocks (${hostTruth})`);
      for (const mode of sequence) {
        modes[file] = mode;
        const answer = await read();
        const blocked = ["502", "network"].includes(mode);
        eq(f.blocked(), blocked, `${file} redirect -> ${mode} expiry (${hostTruth})`);
        if (file === "status.json") {
          eq(answer.key, blocked ? "signInExpired" : mode === "404" ? "noArtifact" : mode === "invalid" ? "probesOnly" : "liveStatus", `ordinary status message after ${mode}`);
        } else {
          eq(Boolean(answer), mode === "valid", `manifest ${mode} usability`);
          // A status failure now reports ordinary diagnostics only if access returned.
          modes["status.json"] = "404";
          if (blocked) modes["status.json"] = "network";
          eq((await f.readHostStatus()).key, blocked ? "signInExpired" : "noArtifact", `manifest ${mode} board message`);
        }
      }
    }
  }
}

const { core } = recovery;
// A clear cancels the pending batch, drops settled failures and prevents a late
// result from replacing a new probe for the same card after recovery.
{
  const tasks = new Map(), resolvers = [], settled = [];
  let timer = 0, calls = 0, aborts = 0;
  const prober = core.createProber({
    fetchImpl: () => { calls++; return new Promise(resolve => resolvers.push(resolve)); },
    schedule: fn => { tasks.set(++timer, fn); return timer; },
    cancel: id => tasks.delete(id), batch: 1,
    makeController: () => ({ signal: {}, abort: () => { aborts++; } }),
    onSettle: key => settled.push(key),
  });
  const pump = async () => {
    const [id, fn] = tasks.entries().next().value;
    tasks.delete(id); fn();
    await new Promise(resolve => setImmediate(resolve));
  };
  prober.request("old", "https://fixture.test/");
  await pump();
  resolvers[0]({ type: "basic", ok: false, status: 503 });
  await new Promise(resolve => setImmediate(resolve));
  eq(prober.result("old").code, 503, "fixture has a settled old failure");
  prober.request("active", "https://fixture.test/");
  prober.request("queued", "https://fixture.test/");
  await pump();
  prober.clear();
  eq(prober.result("old"), null, "expiry clears settled failures");
  eq(prober.stats().queued, 0, "expiry clears queued probes");
  eq(prober.stats().inflight, 0, "expiry frees in-flight slots");
  eq(tasks.size, 0, "expiry cancels pump and probe timers");
  eq(aborts, 1, "expiry aborts the old in-flight transfer");
  eq(calls, 2, "the queued probe never started");
  prober.request("active", "https://fixture.test/");
  await pump();
  resolvers[1]({ type: "basic", ok: false, status: 502 });
  await new Promise(resolve => setImmediate(resolve));
  eq(prober.result("active"), null, "late old failure cannot contaminate recovery");
  eq(prober.pending("active"), true, "late old settlement cannot free a new probe's slot");
  eq(settled.join(","), "old", "discarded probes do not repaint cards");
  resolvers[2]({ type: "basic", ok: true, status: 200 });
  await new Promise(resolve => setImmediate(resolve));
  eq(prober.result("active").ok, true, "fresh recovery probe supplies the result");
  eq(prober.pending("active"), false, "fresh probe settles normally");
}
const claims = vm.runInNewContext(`${marked(html, "evidence-core")}\n${marked(html, "claims")}\nClaims`);
const items = [];
for (const [name, target] of [["Pharos", "https://flow.inspr.at/pharos"], ["PAIMOS site", "https://paimos.com/"]]) {
  const raw = config.services.find(service => service.name === name);
  eq(raw.probe, false, `${name} opts out explicitly`);
  const url = core.resolveTarget(raw, "https://board.test/");
  eq(url, target, `${name} keeps its link`);
  const model = core.serviceModel(raw, url);
  eq(model.probeUrl, null, `${name} has no browser probe`);
  for (const truth of ["none", "stale", "live"]) {
    const ev = core.derive(model, { truth, status: null, probe: { ok: false, kind: "http", code: 503 } });
    eq(ev.l, "off", `${name} ${truth}: no evidence, no failure`);
    eq(ev.word, null, `${name} ${truth}: no status word`);
  }
  const ev = core.derive(model, { truth: "live", status: { containers: { [raw.container]: { running: true } } }, probe: { ok: false } });
  eq(ev.l, "on", `${name} running is green`);
  eq(ev.run, true, `${name} counts as running`);
  items.push({ name, active: true, url, probeUrl: null, ev });
  for (const probe of [null, { ok: true }, { ok: false }, { ok: false, kind: "http", code: 503 }]) {
    const blocked = core.derive({ ...model, probeUrl: target }, { truth: "signin", status: artifact, probe });
    eq(blocked.l, "off", "expired sign-in suppresses old or late probe results");
    eq(blocked.run, null, "expired sign-in claims no host state");
    eq(blocked.ev[1].key, "ev_whySignIn", "expired cards explain sign-in, never a missing file");
    for (const [lang, reason] of [["en", "sign-in expired"], ["de", "Anmeldung abgelaufen"]]) eq(translations[lang][blocked.ev[1].key], reason, `${lang}: translated sign-in reason`);
  }
}
const metric = claims.summarize(items, "live", false);
eq(metric.running.length, 2, "both host-only rows counted");
eq(metric.v, "ok", "both host-only rows yield an ok board");

// The actual sweep pauses probe scheduling, ignores late settlements, and restarts
// by itself on the next readable host artifact. No browser or wall-clock timers.
const sweepModel = core.serviceModel(config.services.find(service => service.name === "Pharos"), "https://flow.inspr.at/pharos");
sweepModel.probeUrl = "https://flow.inspr.at/pharos";
const service = { key: "fixture", model: sweepModel };
const events = [];
const verdicts = [{ state: "none", key: "signInExpired" }, { state: "live", data: artifact }];
const sweepSandbox = {
  EvidenceCore: core, SERVICES: [service], EV: new Map(),
  readHostStatus: async () => verdicts.shift(),
  prober: { clear: () => events.push("clear"), request: key => events.push(key), result: () => ({ ok: false, kind: "http", code: 503 }) },
  document: { documentElement: { dataset: {} } }, reducedMotion: () => true,
  setTimeout: () => 1, clearTimeout() {}, SWEEP_MS: 1000,
  paintItem() {}, renderSummary() {}, renderFoot() {}, console,
};
vm.runInNewContext(`let sweepTimer = 0, sweepRunning = false, lastSweepAt = 0, nextSweepAt = 0, lastTruthWarning = "", TRUTH = {}, HOST_STATUS = null;
  ${cut(html, "refresh")}\n${cut(html, "sweep")}\nthis.api = { sweep, refresh };`, sweepSandbox);
await sweepSandbox.api.sweep();
eq(events.join(","), "clear", "expired board clears probes and schedules none");
eq(sweepSandbox.EV.get("fixture").l, "off", "expired sweep discards probe failures");
sweepSandbox.api.refresh(service);
eq(sweepSandbox.EV.get("fixture").l, "off", "late probe callback cannot relight a card while expired");
await sweepSandbox.api.sweep();
eq(events.join(","), "clear,fixture", "next successful status sweep restarts probes");
eq(sweepSandbox.EV.get("fixture").run, true, "automatic recovery restores host evidence");
for (const lang of ["en", "de"]) {
  const t = key => translations[lang][key];
  const c = { truth: { state: "none", key: "signInExpired" }, t };
  eq(claims.headline(metric, c), t("noHostStatus"), `${lang}: honest headline`);
  eq(claims.subline(metric, c), t("signInFact"), `${lang}: sign-in fact`);
  const truthHTML = vm.runInNewContext(`${cut(html, "truthHTML")}\ntruthHTML`, {
    TRUTH: c.truth, t, esc: value => value, truthTitle: () => t("noHostStatus"),
    button: (action, text) => `<button data-act="${action}">${text}</button>`,
  })(metric);
  for (const key of ["signInExpired", "noHostStatus", "signIn"]) eq(truthHTML.includes(t(key)), true, `${lang}: status row includes ${key}`);
  eq(truthHTML.includes(t("tr_unusable")), false, `${lang}: no misleading unusable message`);
  eq(truthHTML.includes(t("tr_probes")), false, `${lang}: no browser-only claim`);
  const live = { textContent: "" }, hero = { contains: () => false, innerHTML: "" };
  vm.runInNewContext(`${cut(html, "renderHero")}\nrenderHero({ family: false })`, {
    heroCache: "", TRUTH: c.truth, t, document: { activeElement: null },
    $: selector => selector === "#hero" ? hero : selector === "#heroH" ? { textContent: t("noHostStatus") } : live,
    attHTML: () => "", subline: () => t("signInFact"), headline: () => t("noHostStatus"),
    lensOf: () => "off", esc: value => value, truthHTML: () => "", panelHTML: () => "", liveValues() {},
  });
  eq(live.textContent.includes(".."), false, `${lang}: no doubled full stop in the announcement`);
  eq(live.textContent.split(t("signInExpired")).length, 2, `${lang}: expiry announced once`);

  // Execute the actual missing-config startup branch, including its action handler.
  const startup = html.slice(html.indexOf("// ── BOARD"), html.indexOf("function forwardLegacyHash("));
  const listeners = {};
  const storageListeners = {};
  let clicked = false;
  let focused = false, skipRemoved = false, focusCalls = 0;
  const button = { addEventListener: (event, callback) => { listeners[event] = callback; }, focus: () => { focused = true; focusCalls++; } };
  const page = { innerHTML: "", contains: () => focused, querySelector: () => button };
  const error = Object.assign(new Error("sign-in expired"), { signInExpired: true });
  vm.runInNewContext(`(async () => { ${startup} })()`, {
    loadHostdashConfig: async () => { throw error; },
    document: { documentElement: {}, querySelector: selector => selector === ".skip" ? { remove: () => { skipRemoved = true; } } : page },
    window: { addEventListener: (event, callback) => { storageListeners[event] = callback; } }, t, esc: value => value,
    LANGUAGE_KEY: "hostdash.lang", preferredLanguage: () => lang, language: lang,
    signInAgain: () => { clicked = true; },
  });
  await new Promise(resolve => setImmediate(resolve));
  for (const key of ["signInExpired", "signInFact", "signIn"]) eq(page.innerHTML.includes(t(key)), true, `${lang}: short page includes ${key}`);
  eq((page.innerHTML.match(/<button /g) || []).length, 1, `${lang}: short page has one action`);
  eq(skipRemoved, true, `${lang}: short page removes the services skip link`);
  focused = true;
  storageListeners.storage({ key: "hostdash.lang" });
  eq(focused, true, `${lang}: language change preserves focus`);
  eq(focusCalls, 1, `${lang}: language render explicitly restores button focus`);
  listeners.click();
  eq(clicked, true, `${lang}: short page action navigates through sign-in`);
}
const href = "https://board.test/board/?tab=all&_hostdash_signin=old#main";
const first = new URL(recovery.signInUrl(href));
const second = new URL(recovery.signInUrl(href));
eq(first.origin + first.pathname, "https://board.test/board/", "navigation preserves board address");
eq(first.searchParams.get("tab"), "all", "navigation preserves other parameters");
eq(first.hash, "#main", "navigation preserves fragment");
eq(first.href !== second.href, true, "each sign-in action gets a fresh cache key");
let replaced;
const historyState = { fixture: true };
vm.runInNewContext(`${cut(html, "clearSignInQuery")}\nclearSignInQuery()`, {
  URL, window: { location: new URL(href), history: { state: historyState, replaceState: (state, title, href) => { replaced = { state, href }; } } },
});
eq(replaced.href, "https://board.test/board/?tab=all#main", "successful startup removes only the temporary query value");
eq(replaced.state, historyState, "query cleanup preserves history state");

// Exercise the smoke's actual navigation barrier without a browser: the old page
// already looks live, followed by a destroyed context, no root, and a parsing page.
const smoke = await readFile(new URL("./smoke-ui.mjs", import.meta.url), "utf8");
{
  const serviceProbe = vm.runInNewContext(`${marked(smoke, "signin-probe-predicate")}\nserviceProbe`, {
    URL, pageOrigin: "http://127.0.0.1:9349",
  });
  for (const url of ["https://service.test/health", "http://127.0.0.1:9349/ops/", "http://127.0.0.1:3000/", "https://service.test/fixture-signin", "http://127.0.0.1:9349/fixture-signin?probe=1"]) {
    eq(serviceProbe(url), true, `${url}: service fetch remains counted`);
  }
  for (const path of ["/fixture-signin", "/", "/index.html", "/config.js?v=fixture", "/manifest.json", "/status/status.json"]) {
    eq(serviceProbe(`http://127.0.0.1:9349${path}`), false, `${path}: fixture redirect target or app file is not a probe`);
  }
}
// A close without a Browser.close reply rejects its pending call. A hung browser
// is escalated only through its own ChildProcess handle; normal exits skip signals.
{
  const timers = new Map();
  let timer = 0;
  const socket = { readyState: 1, send() {} };
  const api = vm.runInNewContext(`let id = 0, sendTimeoutMs = 2000; const pending = new Map();
    ${marked(smoke, "cdp-close")}\n${marked(smoke, "cdp-send")}\n({ send, pending })`, {
    ws: socket, WebSocket: { OPEN: 1 }, setTimeout: fn => { timers.set(++timer, fn); return timer; }, clearTimeout: id => timers.delete(id),
  });
  const closing = api.send("Browser.close");
  const rejected = assert.rejects(closing, /CDP socket closed/);
  socket.onclose();
  await rejected;
  eq(api.pending.size, 0, "socket close rejects and removes pending calls");
  eq(timers.size, 0, "socket close cancels pending send timeouts");
  const stalled = api.send("Browser.close");
  const timedOut = assert.rejects(stalled, /timed out after 2000 ms/);
  const timeout = timers.values().next().value;
  timers.clear(); timeout();
  await timedOut;
  eq(api.pending.size, 0, "Browser.close has a finite deadline");
  socket.readyState = 3;
  await assert.rejects(api.send("Browser.close"), /socket is not open/);
}
for (const mode of ["exited", "term", "kill", "no-exit-event"]) {
  const child = new EventEmitter();
  const signals = [], disposed = [];
  child.kill = signal => { signals.push(signal); if (mode === "term" || (mode === "kill" && signal === "SIGKILL")) { child.emit("exit"); } };
  child.unref = () => disposed.push("unref");
  child.stdout = { destroy: () => disposed.push("stdout") };
  child.stderr = { destroy: () => disposed.push("stderr") };
  const context = vm.createContext({
    browser: child, browserExited: mode === "exited", ws: { close: () => disposed.push("socket") },
    setTimeout: fn => setImmediate(fn), clearTimeout: timer => clearImmediate(timer),
    localPage: { cleanup: async () => disposed.push("fixture") },
    rm: async () => disposed.push("profile"), profile: "fixture-profile",
  });
  child.on("exit", () => { context.browserExited = true; });
  await vm.runInContext(`${cut(smoke, "waitForBrowserExit")}\n${cut(smoke, "cleanup")}\ncleanup()`, context);
  eq(signals.join(","), mode === "exited" ? "" : mode === "term" ? "SIGTERM" : "SIGTERM,SIGKILL", `${mode}: bounded browser shutdown signals only its child`);
  eq(disposed.join(","), "socket,unref,stdout,stderr,fixture,profile", `${mode}: sockets, streams and fixture cleaned`);
}
const browserPage = vm.createContext({
  window: {}, document: { documentElement: { dataset: { hostTruth: "live" } }, readyState: "complete" },
  localStorage: { setItem() {} },
  location: { hash: "" },
});
let injection = null, removed = 0, sleeps = 0, contextGone = false;
let transitions = [];
const startNavigation = () => {
  transitions = [
    () => { contextGone = true; },
    () => {
      contextGone = false;
      browserPage.window = {};
      browserPage.document = { documentElement: null, readyState: "loading" };
      vm.runInContext(injection, browserPage);
    },
    () => { browserPage.document.documentElement = { dataset: { hostTruth: "live" } }; },
    () => { browserPage.document.readyState = "interactive"; },
  ];
};
const harness = vm.runInNewContext(`${marked(smoke, "signin-navigation")}\n({ load, inNewDocument, until })`, {
  value: async expression => {
    if (contextGone) throw new Error("Execution context was destroyed");
    return vm.runInContext(expression, browserPage);
  },
  sleep: async () => { sleeps++; transitions.shift()?.(); },
  send: async (method, params) => {
    if (method === "Page.addScriptToEvaluateOnNewDocument") {
      assert.equal(injection, null, "previous navigation script was removed");
      injection = params.source;
      return { identifier: "fixture" };
    }
    if (method === "Page.removeScriptToEvaluateOnNewDocument") { injection = null; removed++; return; }
    assert.equal(method, "Page.reload");
    assert.equal(params.ignoreCache, true);
    startNavigation();
  },
});
for (const lang of ["en", "de"]) {
  const before = sleeps;
  await harness.load(lang);
  eq(sleeps - before, 4, `${lang}: reload waits through the old document and parsing`);
}
const beforeClick = sleeps;
await harness.inNewDocument(async () => {
  startNavigation();
  throw new Error("Execution context was destroyed");
});
eq(sleeps - beforeClick, 4, "navigating click waits for its new document after context teardown");
eq(removed, 3, "navigation scripts are removed after use");
const beforeError = sleeps;
await assert.rejects(harness.until("null.dataset", "unexpected error"), /TypeError/);
eq(sleeps, beforeError, "unexpected TypeErrors fail immediately without retrying");
await assert.rejects(harness.inNewDocument(async () => { throw new TypeError("fixture action error"); }), /fixture action error/);
eq(removed, 4, "navigation script is also removed on action failure");
browserPage.document.documentElement = null;
const livePoll = smoke.match(/await until\('([^']+)', "start live"\)/)[1];
eq(vm.runInContext(livePoll, browserPage), false, "live poll tolerates a document with no root");
browserPage.location.hash = "#/smarthome?group=room&search=a";
await assert.rejects(harness.load("en"), /reload retained a fragment/);
eq(removed, 4, "legacy-fragment guard refuses reload before navigation");
browserPage.location.hash = "";
await harness.inNewDocument(async () => {
  startNavigation();
  throw new Error("Inspected target navigated or closed");
});
eq(removed, 5, "target-navigated context errors still wait for and clean up the new document");
console.log(`test-signin: ${checks} checks passed (config, manifest, status, recovery, csb1 rows, EN/DE)`);
