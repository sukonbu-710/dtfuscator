import { RegOp } from "../engine-own/src/reg-compile.js";

export const VM_PACKAGE_HEADER = "SKPKG2";

export function isVmPackage(text) {
  return typeof text === "string" && text.startsWith(VM_PACKAGE_HEADER + "\n");
}

export function isDeliverablePayload(record) {
  if (!record || typeof record.payload !== "string" || !record.payload) return false;
  if (isVmPackage(record.payload)) return true;
  if (record.preset !== "performance") return false;
  return !(record.source === null && record.payloadOnly !== true);
}

export function formatVmPackage(parts) {
  const inv = new Array(parts.opId.length);
  parts.opId.forEach((shuffled, canonical) => { inv[shuffled] = canonical; });
  return [
    VM_PACKAGE_HEADER,
    String(parts.seed >>> 0),
    String(parts.checksum >>> 0) +
      (Number.isInteger(parts.expectedChash) ? ":" + String(parts.expectedChash >>> 0) : ""),
    String(parts.blobLen),
    parts.maskedKey.join(","),
    parts.nonce.join(","),
    inv.join(","),
    String(parts.opId[RegOp.EXTRAARG]),
    parts.hasDeltaPad ? "1" : "0",
    parts.blob,
    parts.fmt3 ? (parts.envDependent ? "32" : "22")
      : parts.fmt2 ? (parts.envDependent ? "30" : "20") : "0",
    "TOKEN:",
  ].join("\n");
}
