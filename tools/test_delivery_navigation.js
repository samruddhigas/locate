#!/usr/bin/env node
"use strict";
const fs = require("fs");
const vm = require("vm");
const assert = require("assert");
const source = fs.readFileSync(require("path").join(__dirname, "..", "deliveryapp", "app.js"), "utf8");

function extractFunction(name) {
  const marker = "function " + name + "(";
  const start = source.indexOf(marker);
  assert(start >= 0, "Missing function: " + name);
  const open = source.indexOf("{", start);
  let depth = 0, quote = null, escaped = false, lineComment = false, blockComment = false, template = false;
  for (let i = open; i < source.length; i++) {
    const ch = source[i], next = source[i + 1];
    if (lineComment) { if (ch === "\n") lineComment = false; continue; }
    if (blockComment) { if (ch === "*" && next === "/") { blockComment = false; i++; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (template) {
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (ch === "`") template = false;
      continue;
    }
    if (ch === "/" && next === "/") { lineComment = true; i++; continue; }
    if (ch === "/" && next === "*") { blockComment = true; i++; continue; }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === "`") { template = true; continue; }
    if (ch === "{") depth++;
    if (ch === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error("Unclosed function: " + name);
}

const names = ["rowsForNavigation", "routeProgressKey", "getRouteProgress", "setRouteProgress",
  "openGoogleMapsNavigation", "navigateToRouteStop", "renderRouteNavigation"];
const code = names.map(extractFunction).join("\n") + "\n;globalThis.__test={rowsForNavigation,routeProgressKey,getRouteProgress,setRouteProgress,openGoogleMapsNavigation,navigateToRouteStop,renderRouteNavigation};";
const store = new Map();
const opened = [];
const elements = {
  publishedRouteNavigation: { hidden: true },
  routeNavProgress: {}, routeNavCustomer: {}, routeNavMeta: {},
  routeNavProgressFill: { style: {} },
  publishedRouteStart: {}, routeNavNext: {}, routeNavRestart: {}, routeNavStatus: {}
};
const context = {
  state: {
    user: { name: "SANDIP" },
    publishedRouteInfo: { route_date: "2026-11-29", route_version: 4 },
    publishedRoute: [
      { stop_order: 3, booking_key: "B3", consumer_no: "C3", lat: 21.2, lng: 79.2 },
      { stop_order: 1, booking_key: "B1", consumer_no: "C1", lat: 21.0, lng: 79.0 },
      { stop_order: 2, booking_key: "B2", consumer_no: "C2", lat: 21.1, lng: 79.1 }
    ],
    rows: [
      { booking: "B1", consumer: "C1", name: "Customer One", area: "Area 1" },
      { booking: "B2", consumer: "C2", name: "Customer Two", area: "Area 2" },
      { booking: "B3", consumer: "C3", name: "Customer Three", area: "Area 3" }
    ],
    done: new Set()
  },
  localStorage: {
    getItem: k => store.has(k) ? store.get(k) : null,
    setItem: (k, v) => store.set(k, String(v))
  },
  URLSearchParams,
  window: { AndroidLocation: { openNavigation: url => opened.push(url) } },
  $: id => elements[id],
  localDateKey: () => "2026-11-29",
  renderPublishedRouteMap: () => context.__test.renderRouteNavigation()
};
vm.createContext(context);
vm.runInContext(code, context);
const t = context.__test;

assert.deepStrictEqual(Array.from(t.rowsForNavigation(), x => x.booking_key), ["B1", "B2", "B3"]);
assert.strictEqual(t.getRouteProgress(), 0);
t.renderRouteNavigation();
assert.strictEqual(elements.routeNavProgress.textContent, "STOP 1 OF 3");
elements.publishedRouteStart.onclick();
assert.strictEqual(opened.length, 1);
assert(opened[0].includes("destination=21.0%2C79.0"));
assert(opened[0].includes("dir_action=navigate"));
assert(!opened[0].includes("waypoints="));
assert.strictEqual(t.getRouteProgress(), 0);
assert.strictEqual(elements.routeNavCustomer.textContent, "Customer One");

elements.routeNavNext.onclick();
assert.strictEqual(opened.length, 2);
assert(opened[1].includes("destination=21.1%2C79.1"));
assert.strictEqual(t.getRouteProgress(), 1);
assert.strictEqual(elements.routeNavProgress.textContent, "STOP 2 OF 3");
assert.strictEqual(elements.routeNavCustomer.textContent, "Customer Two");

elements.routeNavNext.onclick();
assert.strictEqual(opened.length, 3);
assert(opened[2].includes("destination=21.2%2C79.2"));
assert.strictEqual(t.getRouteProgress(), 2);
assert.strictEqual(elements.routeNavNext.disabled, true);
assert.strictEqual(context.state.done.size, 0, "Navigation must never mark a delivery complete");

elements.routeNavRestart.onclick();
assert.strictEqual(t.getRouteProgress(), 0);
assert.strictEqual(elements.routeNavProgress.textContent, "STOP 1 OF 3");
assert.throws(() => t.openGoogleMapsNavigation({ lat: "bad", lng: 79 }), /valid GPS coordinates/);
console.log("Sequential DeliveryApp navigation tests passed: route order, single-stop Google Maps URLs, next stop, persistent progress, restart, and no delivery auto-completion.");
