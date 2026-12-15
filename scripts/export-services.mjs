#!/usr/bin/env node
// HOSTD-97. Offline projection of host evidence, with no network or browser probes.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { cut, marked } from "./page-source.mjs";

function check(valid) {
  if (!valid) throw new Error("Invalid board data");
}

// Only code bundled with this exporter can run. In particular, never read
// index.html from the deployed board or interpolate input into the program.
function shippedCode() {
  const page = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const helpers = [
    "localize", "isObject", "objectOr", "arrayOrEmpty", "stringOr", "isLocalizable", "localizedOr",
    "cleanNoCard", "cleanMeta", "cleanWings", "cleanServices", "cleanPresentation", "cleanContact",
    "manifestToConfig",
  ];
  return vm.runInNewContext([
    marked(page, "evidence-core"),
    ...helpers.map(name => cut(page, name)),
    "({ EvidenceCore, manifestToConfig, localize })",
  ].join("\n"), { language: "en" });
}

// Reject special files and bound actual bytes read, even if a file grows.
function readInput(path) {
  const limit = 1024 * 1024;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    check(stat.isFile() && stat.size <= limit);
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length);
      if (!count) break;
      length += count;
    }
    check(length === stat.size);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
  } finally {
    closeSync(fd);
  }
}

// The legacy config is one assignment of a data literal. Parse JSON values
// plus identifier keys, comments and trailing commas. Reject executable JS.
function configLiteral(text) {
  const token = /\s+|\/\/[^\r\n\u2028\u2029]*|\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|[a-zA-Z_$][\w$]*|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\],:;.=]/y;
  let next;
  function advance() {
    const previous = next;
    do {
      if (token.lastIndex === text.length) {
        next = null;
        return previous;
      }
      const match = token.exec(text);
      check(match);
      next = match[0];
    } while (/^[\s/]/.test(next));
    return previous;
  }
  function expect(symbol) {
    check(advance() === symbol);
  }
  function value(depth) {
    check(depth < 64 && next !== null);
    if (next !== "{" && next !== "[") return JSON.parse(advance());
    const array = advance() === "[";
    const end = array ? "]" : "}";
    const result = array ? [] : Object.create(null);
    while (next !== end) {
      if (array) {
        result.push(value(depth + 1));
      } else {
        const key = advance();
        check(key && /^["a-zA-Z_$]/.test(key));
        const name = key.startsWith('"') ? JSON.parse(key) : key;
        check(name !== "__proto__" && !Object.hasOwn(result, name));
        expect(":");
        result[name] = value(depth + 1);
      }
      if (next !== end) expect(",");
    }
    advance();
    return result;
  }
  advance();
  for (const symbol of ["window", ".", "HOSTDASH_CONFIG", "="]) expect(symbol);
  const config = value(0);
  if (next === ";") advance();
  check(next === null);
  return config;
}

function loadBoard(dir, manifestToConfig) {
  let manifest;
  try {
    manifest = readInput(join(dir, "manifest.json"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (manifest !== undefined) {
    try {
      return manifestToConfig(JSON.parse(manifest));
    } catch { /* The browser also falls back on malformed or unsupported manifests. */ }
  }
  return configLiteral(readInput(join(dir, "config.js")));
}

function label(text) {
  // Keep the board's display names (including dotted names and ampersands).
  // No paths, addresses with credentials, markup, control or format characters.
  check(text === text.trim() && Buffer.byteLength(text) <= 96);
  check(/^[\p{L}\p{M}\p{N} ._'()&+-]+$/u.test(text));
  check(!/-----begin|password|bearer |api[-_]key|(?:^| )(?:pat_|sk-|ghp_|github_pat_|xoxb-)/i.test(text));
  return text;
}

function snapshot(dir, path, host) {
  check(host.length <= 253 && host.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)));
  const { EvidenceCore: core, localize, manifestToConfig } = shippedCode();
  const board = loadBoard(dir, manifestToConfig);
  const status = JSON.parse(readInput(path));
  check(board.host.name === host && status.host === host);
  check(status.version === undefined || status.version === 1);
  const now = Math.floor(Date.now() / 1000);
  const { state, generated } = core.judgeArtifact(status, now * 1000, 300_000);
  check(state === "live" && Number.isSafeInteger(generated) && now - generated < 300);

  // The board groups by wing declaration order, then by card declaration
  // order within the wing. A card without a matching wing is never displayed.
  check(Array.isArray(board.wings) && Array.isArray(board.services));
  const groups = new Map();
  for (const wing of board.wings) {
    check(typeof wing.id === "string" && wing.id && !groups.has(wing.id));
    groups.set(wing.id, { name: wing.name, cards: [] });
  }
  for (const card of board.services) groups.get(card?.wing)?.cards.push(card);

  const services = [];
  const ids = new Set();
  const states = {
    up: "running", running: "running", jobok: "ok", stopped: "stopped",
    jobfail: "fault", fault: "fault", muted: "muted",
  };
  for (const [wing, section] of groups) {
    if (!section.cards.length) continue;
    const group = label(localize(section.name));
    for (const card of section.cards) {
      const name = label(localize(card.name));
      const hash = createHash("sha256").update(JSON.stringify([host, wing, name])).digest("hex");
      const id = "svc-" + hash.slice(0, 16);
      check(!ids.has(id) && services.length < 128);
      ids.add(id);
      const model = core.serviceModel(card, null);
      const verdict = core.derive(model, { truth: "live", status, probe: null });
      services.push({ id, group, name, state: states[verdict.s] ?? "unknown" });
    }
  }
  check(services.length > 0);
  return { schema: "inspr.hostdash.services.v1", host, generated, services };
}

try {
  check(process.argv.length === 5);
  const document = JSON.stringify(snapshot(...process.argv.slice(2))) + "\n";
  check(Buffer.byteLength(document) <= 64 * 1024);
  process.stdout.write(document);
} catch {
  // No input fragments, paths, or exception messages in service logs.
  console.error("HostDash service export unavailable");
  process.exitCode = 1;
}
