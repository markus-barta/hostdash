#!/usr/bin/env node
// HOSTD-92: exercise the shipped decision and startup, with no browser or network.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import vm from "node:vm";
import { marked, cut } from "./page-source.mjs";

const root = new URL("../", import.meta.url);
const html = await readFile(new URL("public/index.html", root), "utf8");
const source = marked(html, "legacy-hash");
const target = vm.runInNewContext(`${source}\nlegacyHashTarget`, { URL });
const configs = new Map();
for (const entry of await readdir(new URL("hosts/", root), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const source = await readFile(new URL(`hosts/${entry.name}/config.js`, root), "utf8");
  configs.set(entry.name, vm.runInNewContext(`${source}\nwindow.HOSTDASH_CONFIG`, { window: {} }));
}
const config = configs.get("hsb0");
const origin = "http://hausnetz.lan/";
const forward = [
  "#/overview", "#/devices", "#devices", "#/Devices/abc", "#/devices/",
  "#/diagram2/view/x/y", "#/diagram2", "#/diagram/a/b", "#/map/abc", "#/building",
  "#/settings/floors", "#/settings", "#/help/discovery/x", "#/releases", "#/smarthome",
  "#/smarthome?group=room&search=a", "#/smarthome/AU-1?x=1", "#/wiring", "#/inventory",
  "#/inbox", "#/activity", "#/sheets", "#/settings/site/discovery",
  "#/diagram2/view/a%2Fb/c", "#/smarthome?search=https%3A%2F%2Fexample.test",
];
const stay = [
  "", "#", "#/", "#/topology", "#/devicesx", "#/host/hsb0", "#/smarthomes",
  "#/diagram22", "#/mapping", "#main", "#/devices?x=1", "#//example.test/devices",
  "#/javascript:alert(1)",
];
let checks = 0;
const equal = (actual, expected, label) => { assert.equal(actual, expected, label); checks += 1; };
for (const hash of forward) equal(target(hash, config), origin + hash, `forward ${hash}`);
for (const hash of stay) equal(target(hash, config), null, `stay ${hash}`);
for (const [host, other] of configs) {
  if (host === "hsb0") continue;
  for (const hash of forward) equal(target(hash, other), null, `${host} stays on ${hash}`);
}

const malformed = [
  undefined, null, false, 1, "hsb0", [], {},
  ...[null, false, 1, "http://hausnetz.lan/", [], {}, { origin: null }, { origin: 1 }]
    .map(legacyHash => ({ legacyHash })),
  ...["", "invalid", "hausnetz.lan", "//hausnetz.lan/", "http://hausnetz.lan",
    "ftp://hausnetz.lan/", "javascript:alert(1)", "data:text/plain,test",
    "http://user:pass@hausnetz.lan/", "http://user@hausnetz.lan/", "http://@hausnetz.lan/",
    "http://hausnetz.lan/ops/", "http://hausnetz.lan/?x=1", "http://hausnetz.lan/#main",
    "http://hausnetz.lan/?", "http://hausnetz.lan/#", " http://hausnetz.lan/",
    "http://hausnetz.lan/\n", "http://hausnetz.lan/./", "http:////hausnetz.lan/",
    "http://hausnetz.lan\\", "http://hausnetz.lan:bad/"]
    .map(origin => ({ legacyHash: { origin } })),
  { get legacyHash() { throw new Error("invalid config"); } },
  { legacyHash: { get origin() { throw new Error("invalid origin"); } } },
];
for (const [index, bad] of malformed.entries()) {
  for (const hash of forward) equal(target(hash, bad), null, `malformed config ${index}, ${hash}`);
}
for (const hash of [undefined, null, 1, {}, [], { toString() { throw new Error("not a hash"); } }]) {
  equal(target(hash, config), null, "malformed hash");
}
for (const manifest of [
  { ...config, __source: "manifest-json" },
  { ...config, schema: "inspr.hostdash.config.v1" },
]) {
  for (const hash of forward) equal(target(hash, manifest), null, `manifest ignores ${hash}`);
}
for (const origin of ["https://example.test/", "http://example.test:8080/"]) {
  equal(target("#/devices", { legacyHash: { origin } }), `${origin}#/devices`, "destination comes from config");
}
equal(target("#///DEVICES/a%2fb", config), `${origin}#///DEVICES/a%2fb`, "router slash/case behavior and exact encoding");

// Use the real config-selection function: a manifest must not inherit legacyHash.
const selectedManifest = await vm.runInNewContext(`${cut(html, "arrayOrEmpty")}\n${cut(html, "cleanNoCard")}\n(${cut(html, "loadHostdashConfig")})()`, {
  FALLBACK_CONFIG: config,
  objectOr: value => value || {},
  cleanPresentation: value => value || {},
  cleanContact: value => value || null,
  loadManifestConfig: async () => ({ __source: "manifest-json", slug: "hsb0", noCard: [] }),
});
equal(selectedManifest.legacyHash, undefined, "manifest selection drops fallback legacyHash");

// Run the real startup call sites. A blocked replacement must still stop rendering;
// on a normal board, the installed listener must forward a later bookmark.
const startup = html.slice(html.indexOf("// ── BOARD"), html.indexOf("const PRESENTATION ="));
// Static chrome must be ready before config loading, even when config is missing.
// Execute the shipped functions and call sites against small DOM fixtures.
const chrome = html.slice(html.indexOf("function hydrateIcons("), html.indexOf("// ── CONFIG:"));
const iconNode = { dataset: { icon: "search" }, outerHTML: "" };
const labelNode = { getAttribute: () => "search", textContent: "" };
const buttonNode = { dataset: { language: "de" }, setAttribute(name, value) { this[name] = value; } };
const missingConfig = new Error("config missing");
await assert.rejects(vm.runInNewContext(`(async () => { ${chrome}\n${startup} })()`, {
  document: { getElementById: () => ({ innerHTML: "" }) },
  $$: selector => ({
    "[data-icon]": [iconNode], "[data-i18n]": [labelNode], "[data-language]": [buttonNode],
  })[selector] || [],
  icon: name => `<svg data-name="${name}"></svg>`,
  t: key => ({ search: "Suchen", configMissing: "Konfiguration fehlt" })[key],
  language: "de",
  esc: value => value,
  loadHostdashConfig: async () => {
    equal(iconNode.outerHTML, '<svg data-name="search"></svg>', "icons hydrated before config load");
    equal(labelNode.textContent, "Suchen", "chrome translated before config load");
    equal(buttonNode["aria-pressed"], "true", "language selected before config load");
    throw missingConfig;
  },
}), error => error === missingConfig);
checks += 1;

async function boot(hash, selected, pageOrigin = "http://hsb0.lan") {
  const replaced = [];
  const listeners = new Map();
  let renders = 0;
  let finished = false;
  const location = { href: `${pageOrigin}/${hash}`, hash, origin: pageOrigin, replace: url => replaced.push(url) };
  const run = vm.runInNewContext(`(async () => { ${source}\n${cut(html, "clearSignInQuery")}\n${startup}\nrenderBoard(); })()`, {
    URL,
    window: { location, addEventListener: (event, handler) => listeners.set(event, handler) },
    document: { documentElement: { dataset: {} } },
    loadHostdashConfig: async () => selected,
    renderBoard: () => { renders += 1; },
  });
  run.then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  return { location, replaced, listeners, renders, finished };
}
const initial = await boot("#/diagram2/view/a%2Fb/c", config);
equal(initial.replaced[0], `${origin}#/diagram2/view/a%2Fb/c`, "initial replacement");
equal(initial.replaced.length, 1, "one initial replacement");
equal(initial.renders, 0, "forwarding suspends startup before the board can render");
equal(initial.finished, false, "blocked navigation suspends startup");
for (const hash of ["#/devices", "#main"]) {
  const board = await boot(hash, config, "http://hausnetz.lan");
  equal(board.finished, true, `same-origin ${hash} finishes startup`);
  equal(board.renders, 1, `same-origin ${hash} allows board rendering`);
  equal(board.replaced.length, 0, `same-origin ${hash} has no replacement`);
  board.location.hash = "#/settings";
  equal(board.listeners.get("hashchange")(), false, "same-origin hashchange does not forward");
  equal(board.replaced.length, 0, "same-origin hashchange has no replacement");
}
for (const hash of ["#main", "#/topology"]) {
  const board = await boot(hash, config);
  equal(board.finished, true, `${hash} finishes startup`);
  equal(board.renders, 1, `${hash} allows board rendering`);
  equal(board.replaced.length, 0, `${hash} has no replacement`);
  board.location.hash = "#/smarthome?group=room&search=a";
  board.listeners.get("hashchange")();
  equal(board.replaced[0], `${origin}#/smarthome?group=room&search=a`, "hashchange exact replacement");
}
for (const selected of [configs.get("hsb1"), selectedManifest]) {
  const board = await boot("#/devices", selected);
  equal(board.finished, true, "other/manifest board finishes startup");
  board.location.hash = "#/settings";
  board.listeners.get("hashchange")();
  equal(board.replaced.length, 0, "other/manifest board ignores load and hashchange");
}
console.log(`test-legacy-hash: ${checks} checks passed (${configs.size} real board configs)`);
