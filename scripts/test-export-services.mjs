#!/usr/bin/env node
// HOSTD-97. Exercise the exporter process with synthetic host reports. Optionally
// pass a path to another copy of export-services.mjs to check the packaged code.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { marked } from "./page-source.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const exporter = resolve(process.argv[2] || join(root, "scripts/export-services.mjs"));
const temp = mkdtempSync(join(tmpdir(), "hostdash-export-"));
after(() => rmSync(temp, { recursive: true, force: true }));
const now = 2_000_000_000;
const canary = "fixture-only-never-export";
// Fix the clock so the exact second of expiry is deterministic. A network
// attempt must fail the test, even when the caller ignores the probe error.
const preload = `import { Socket } from "node:net";
  Date.now = () => ${now}000;
  globalThis.fetch = Socket.prototype.connect = () => process.exit(93);`;
const instrument = "--import=data:text/javascript," + encodeURIComponent(preload);
const host = "node-a";
const board = {
  host: { name: host },
  wings: [{ id: "web", name: "Web" }],
  services: [{ wing: "web", name: "API", container: "backend" }],
};
const status = {
  schema: "inspr.hostdash.status.v1", version: 1, host, generated: now - 61,
  containers: { backend: { running: true } },
};
const asScript = config => `window.HOSTDASH_CONFIG = ${JSON.stringify(config)};\n`;
const json = value => typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value);
let invocations = 0;
function run({ config = board, manifest, report = status, expected = host, linked = false } = {}) {
  const dir = join(temp, String(++invocations));
  mkdirSync(dir);
  if (config !== null) writeFileSync(join(dir, "config.js"), typeof config === "string" ? config : asScript(config));
  if (manifest !== undefined) writeFileSync(join(dir, "manifest.json"), json(manifest));
  const file = join(dir, "status.json");
  if (report !== null) writeFileSync(linked ? file + ".target" : file, json(report));
  if (linked) symlinkSync(file + ".target", file);
  const result = spawnSync(process.execPath, [instrument, exporter, dir, file, expected], {
    encoding: "utf8", timeout: 5000, env: {},
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.notEqual(result.status, 93, "export tried to probe a service");
  assert.ok(!result.stdout.includes(canary) && !result.stderr.includes(canary), "private input appeared in output");
  return result;
}

function read(options = {}) {
  const { status: code, stdout, stderr } = run(options);
  assert.equal(code, 0, stderr);
  assert.equal(stderr, "");
  assert.ok(Buffer.byteLength(stdout) <= 64 * 1024);
  const snapshot = JSON.parse(stdout);
  assert.deepEqual(Object.keys(snapshot).sort(), ["generated", "host", "schema", "services"]);
  assert.equal(snapshot.schema, "inspr.hostdash.services.v1");
  assert.equal(snapshot.host, options.expected ?? host);
  assert.equal(snapshot.generated, Number((options.report ?? status).generated));
  const rows = snapshot.services;
  assert.ok(Array.isArray(rows) && rows.length > 0 && rows.length <= 128);
  assert.equal(new Set(rows.map(s => s.id)).size, rows.length);
  for (const row of rows) {
    assert.deepEqual(Object.keys(row).sort(), ["group", "id", "name", "state"]);
    assert.match(row.id, /^svc-[0-9a-f]{16}$/);
    assert.ok(["running", "ok", "stopped", "fault", "muted", "unknown"].includes(row.state));
    for (const text of [row.name, row.group]) {
      assert.equal(text, text.trim());
      assert.ok(text && Buffer.byteLength(text) <= 96);
    }
  }
  return rows;
}

function reject(options, reason) {
  const { status: code, stdout, stderr } = run(options);
  assert.notEqual(code, 0, reason);
  assert.equal(stdout, "", reason);
  assert.ok(stderr.trim() && stderr.length < 256 && !stderr.includes(temp) && !stderr.includes("\n    at "), reason);
}

// The oracle evaluates only checked-in, trusted sources. Synthetic, untrusted
// board files go to the CLI as data and are never evaluated by this harness.
const html = readFileSync(join(root, "public/index.html"), "utf8");
const core = vm.runInNewContext(`${marked(html, "evidence-core")}\nEvidenceCore`, { URL });
const sourceOf = name => readFileSync(join(root, "hosts", name, "config.js"), "utf8");
const english = value => value.en ?? value;
const states = {
  running: "running", up: "running", jobok: "ok", stopped: "stopped",
  fault: "fault", jobfail: "fault", muted: "muted", checking: "unknown", unknown: "unknown",
};
test("every shipped board exports the visible cards in group order with the board's host-only verdicts", () => {
  for (const expected of ["csb0", "csb1", "hsb0", "hsb1", "hsb8", "hsb9"]) {
    const config = sourceOf(expected);
    const actual = vm.runInNewContext(`${config}\nwindow.HOSTDASH_CONFIG`, { window: {} });
    const report = { ...status, host: expected, containers: {}, units: {}, extras: {}, http: {} };
    for (const [i, svc] of actual.services.entries()) {
      if (svc.container) report.containers[svc.container] = { running: i % 4 !== 1 };
      if (svc.unit) report.units[svc.unit] = { running: i % 4 !== 2 };
      if (svc.extra) report.extras[svc.extra] = { health: "OK", desired_volume: 0 };
      if (svc.httpKey) report.http[svc.httpKey] = { code: 503 };
    }
    const wanted = [];
    for (const group of actual.wings) {
      for (const svc of actual.services.filter(s => s.wing === group.id)) {
        const model = core.serviceModel(svc, core.resolveTarget(svc, "https://board.test/"));
        const verdict = core.derive(model, { truth: "live", status: report, probe: null });
        wanted.push({ group: english(group.name), name: english(svc.name), state: states[verdict.s] });
      }
    }
    const rows = read({ config, expected, report });
    assert.deepEqual(rows.map(({ group, name, state }) => ({ group, name, state })), wanted, expected);
  }
});

test("deployed config overrides apply without changing IDs or including routes", () => {
  const config = sourceOf("hsb0");
  const deployed = config
    .replace('name: "In flight", purpose:', 'name: "In flight", container: "hsb0-home", purpose:')
    .replace('url: "http://hsb0.lan/ops/", sameHost: true, path: "/ops/"', 'url: "http://hausnetz.lan/", sameHost: false, path: "/"');
  const options = { expected: "hsb0", report: { ...status, host: "hsb0", containers: { "hsb0-home": { running: true } } } };
  const original = read({ ...options, config });
  const updated = read({ ...options, config: deployed });
  assert.equal(original.find(s => s.name === "In flight").state, "unknown");
  assert.equal(updated.find(s => s.name === "In flight").state, "running");
  assert.deepEqual(updated.map(s => s.id), original.map(s => s.id));
});

test("a valid manifest wins and preserves wing order, localization and IDs across reordering", () => {
  const manifest = {
    ...board, schema: "inspr.hostdash.config.v1", version: 1,
    wings: [{ id: "ops", name: { de: "Betrieb", en: "Ops" } }, ...board.wings],
    services: [
      { wing: "web", name: "Reader", unit: "task.timer" },
      { wing: "ops", name: { de: "Dienst", en: "Reader" }, container: "backend" },
      { wing: "ops", name: "Worker", httpKey: "worker" },
    ],
  };
  const report = { ...status, units: { "task.timer": { running: false } }, http: { worker: { code: 500 } } };
  const rows = read({ manifest, report });
  assert.deepEqual(rows.map(s => [s.group, s.name, s.state]), [
    ["Ops", "Reader", "running"], ["Ops", "Worker", "fault"], ["Web", "Reader", "stopped"],
  ]);
  const reordered = read({ manifest: { ...manifest, services: [...manifest.services].reverse() }, report });
  assert.deepEqual(reordered, [rows[1], rows[0], rows[2]]);
  assert.deepEqual(read({ config: null, manifest, report }), rows);
  assert.equal(read({ manifest: "{" })[0].name, "API");
  reject({ manifest: { ...manifest, host: { name: "node-b" } } }, "wrong host in a valid manifest");
});

test("service states distinguish a failed check, a failed job, a finished job, muting and missing evidence", () => {
  const cases = [
    ["Running", { container: "backend" }, "running"],
    ["HTTP error", { container: "backend", httpKey: "failed" }, "fault"],
    ["Silent", { httpKey: "silent" }, "fault"],
    ["Disabled timer", { unit: "off.timer" }, "stopped"],
    ["Completed", { unit: "once.service" }, "ok"],
    ["Failed job", { unit: "failed.timer" }, "fault"],
    ["Muted", { extra: "quiet" }, "muted"],
    ["Self report", { extra: "up" }, "running"],
    ["Fault", { extra: "bad", container: "backend" }, "fault"],
    ["Browser only", { url: "https://board.test/", status: "online" }, "unknown"],
    ["No probe", { url: "https://board.test/", sameHost: true, path: "/" }, "unknown"],
    ["Malformed", { container: "malformed", httpKey: "missing" }, "unknown"],
  ];
  const config = {
    ...board, services: cases.map(([name, details]) => ({
      name, wing: "web", purpose: canary, foot: canary, ...details,
    })),
  };
  const report = {
    ...status,
    containers: { ...status.containers, malformed: { running: "yes" }, [canary]: { running: true } },
    units: { "off.timer": { running: false }, "once.service": { type: "oneshot", active: "inactive", running: false } },
    jobs: { "off.timer": { ok: true }, "once.service": { ok: true }, "failed.timer": { ok: false } },
    extras: { quiet: { health: "OK", desired_volume: 0 }, up: { health: "OK" }, bad: { health: canary } },
    http: { silent: { code: "000" }, failed: { code: 503 }, missing: { code: null } },
  };
  const rows = read({ config, report });
  assert.deepEqual(rows.map(s => [s.name, s.state]), cases.map(([name, , state]) => [name, state]));
});

test("original source time survives export and expires at 300 seconds", () => {
  for (const generated of [now - 299, now + 120, String(now - 12)]) read({ report: { ...status, generated } });
  for (const generated of [now - 300, now + 121, now + 0.25, null, undefined, "Infinity"]) {
    reject({ report: { ...status, generated } }, `invalid time ${generated}`);
  }
});

test("missing and incompatible inputs never produce a partial snapshot", () => {
  for (const report of [null, "{", { ...status, host: "node-b" }, { ...status, host: undefined },
    { ...status, schema: "unknown" }, { ...status, version: 2 }]) {
    reject({ report }, "bad report");
  }
  reject({ config: null }, "no config or manifest");
  reject({ config: { ...board, host: { name: "node-b" } } }, "wrong board");
  reject({ expected: "node-b" }, "wrong expected host");
  reject({ config: asScript(board) + `window.changed = "${canary}";` }, "executable postlude");
  reject({ config: asScript(board).replace('"API"', `(() => "${canary}")()`) }, "computed value");
});

test("input files are bounded UTF-8 data and may not redirect to another report", () => {
  reject({ linked: true }, "status symlink");
  reject({ report: JSON.stringify(status) + " ".repeat(1024 * 1024) }, "oversized valid JSON");
  // A lossy decoder would silently accept the rest of this valid report.
  const prefix = JSON.stringify(status).slice(0, -1) + ',"detail":"';
  reject({ report: Buffer.concat([Buffer.from(prefix), Buffer.from([0xff]), Buffer.from('"}')]) }, "invalid UTF-8");
});

test("service count, unique identities and UTF-8 byte budget are bounded", () => {
  const many = count => ({ ...board, services: Array.from({ length: count }, (_, i) => ({ wing: "web", name: `API ${i}` })) });
  assert.equal(read({ config: many(128) }).length, 128);
  reject({ config: many(129) }, "129 services");
  reject({ config: many(0) }, "no services");
  reject({ config: { ...board, services: [...board.services, ...board.services] } }, "duplicate identity");
  const withName = name => ({ ...board, services: [{ ...board.services[0], name }] });
  assert.equal(read({ config: withName("Ü".repeat(48)) })[0].name, "Ü".repeat(48));
  for (const name of ["", "  ", "Ü".repeat(49), "A\nB", "A\u202eB", "https://board.test/", "<b>API</b>", `Bearer ${canary}`]) {
    reject({ config: withName(name) }, "bad service label");
    reject({ config: { ...board, wings: [{ id: "web", name }] } }, "bad group label");
  }
});
