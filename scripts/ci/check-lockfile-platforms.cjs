#!/usr/bin/env node
// Fail when package-lock.json is missing platform-specific optional packages.
//
// Some npm versions drop optional dependencies for other platforms when the
// lockfile is regenerated on one machine (for example on macOS). `npm ci` on
// Linux then installs nothing for those packages, and native modules such as
// sharp crash at startup inside the Alpine service images.
//
// For every locked package that lists optionalDependencies, each optional
// dependency must resolve to an entry in the lockfile.
"use strict";

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "../..");
const lock = JSON.parse(
  fs.readFileSync(path.join(root, "package-lock.json"), "utf8"),
);
const packages = lock.packages || {};

function resolves(parentKey, name) {
  let base = parentKey;
  for (;;) {
    const candidate = base
      ? `${base}/node_modules/${name}`
      : `node_modules/${name}`;
    if (packages[candidate]) return true;
    if (!base) return false;
    const idx = base.lastIndexOf("/node_modules/");
    base = idx >= 0 ? base.slice(0, idx) : "";
  }
}

const missing = [];
for (const [key, meta] of Object.entries(packages)) {
  for (const name of Object.keys(meta.optionalDependencies || {})) {
    if (!resolves(key, name)) missing.push(`${key || "(root)"} -> ${name}`);
  }
}

if (missing.length) {
  console.error(
    `[lockfile] ${missing.length} optional platform package(s) are missing from package-lock.json:`,
  );
  for (const line of missing.slice(0, 40)) console.error(`  ${line}`);
  if (missing.length > 40)
    console.error(`  ... and ${missing.length - 40} more`);
  console.error(
    "[lockfile] Regenerate the lockfile so it keeps every platform (Linux/musl builds need them).",
  );
  process.exit(1);
}

console.log("[lockfile] optional platform packages present");
