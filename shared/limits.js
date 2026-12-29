import { getNumber } from "./config.js";

export const DEFAULT_MAX_SOURCE_BYTES = 5 * 1024 * 1024;

function resolveMaxSourceBytes() {
  const n = getNumber("MAX_SOURCE_BYTES", DEFAULT_MAX_SOURCE_BYTES);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MAX_SOURCE_BYTES;
  return Math.floor(n);
}

export const MAX_SOURCE_BYTES = resolveMaxSourceBytes();

export const DEFAULT_GUEST_RATE_LIMIT = 5;

function resolveGuestRateLimit() {
  const n = getNumber("GUEST_RATE_LIMIT", DEFAULT_GUEST_RATE_LIMIT);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_GUEST_RATE_LIMIT;
  return Math.floor(n);
}

export const GUEST_RATE_LIMIT = resolveGuestRateLimit();

export function formatSourceLimit(bytes = MAX_SOURCE_BYTES) {
  if (bytes % (1024 * 1024) === 0) return `${bytes / (1024 * 1024)}MB`;
  if (bytes % 1024 === 0) return `${bytes / 1024}KB`;
  return `${bytes}バイト`;
}

export function codeTooLargeMessage() {
  return `コードが大きすぎます（上限${formatSourceLimit()}）`;
}

export function fileTooLargeMessage() {
  return `ファイルが大きすぎます（上限${formatSourceLimit()}）。`;
}

export function isWithinSourceLimit(byteLength) {
  return Number.isFinite(byteLength) && byteLength <= MAX_SOURCE_BYTES;
}
