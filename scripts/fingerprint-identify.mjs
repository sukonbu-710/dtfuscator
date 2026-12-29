#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { extractFingerprintId } from "../shared/reversal.js";

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/fingerprint-identify.mjs <file>");
  process.exit(2);
}
const content = readFileSync(file, "utf8");
const id = extractFingerprintId(content);
if (!id) {
  console.log(JSON.stringify({ found: false, fingerprintId: null }));
  process.exit(1);
}
console.log(JSON.stringify({ found: true, fingerprintId: id }));
