import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

const { generateBootstrapLoader } = await import(join(root, "shared", "loader.js"));
const { buildSource, obfuscateRaw, getGuardPackage } = await import(join(root, "shared", "obfuscate.js"));
const { encryptGuard, guardTicketLines, guardAad } = await import(join(root, "shared", "guard.js"));
const { aeadDecrypt } = await import(join(root, "shared", "aead.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));
const { payloadStamp } = await import(join(root, "shared", "stamp.js"));
const { chacha20Crypt } = await import(join(root, "shared", "chacha.js"));
const { base85Decode, lzDecompress } = await import(join(root, "shared", "compress.js"));

let failures = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`); if (!ok) failures++; };

const MARKERS = [
  "Lur" + "aph", "Lua " + "Land", "Zame2" + "JAGDr",
  "core globals", "core property surface", "engine surface depth",
  "sandbox marker globals", "memstorage roundtrip", "character appearance shape",
  "reflection metadata consistency", "enum registry consistency",
  "Path2D release-729", "GetMemStats", "checkResults", "AntiEnvReplica",
  "fromUnixTimestamp(1234567890", "_mzq4x8kv2n_CHUNK__",
];

const userCode = 'print("exposure probe")\nlocal t = { a = 1 }\nreturn t';

const bootstrap = generateBootstrapLoader({ baseUrl: "https://example.invalid" });

const localShare = randomBytes(32);
const guardEnc = encryptGuard(getGuardPackage(), localShare, payloadStamp());
const ticket = [
  "--SKTICKET:/x/probe",
  `--SKKEY:${localShare.toString("hex")}`,
  `--SKNONCE:${randomBytes(12).toString("hex")}`,
  "--SKCHAL:0123456789abcdeffedcba9876543210",
  `--SKSTAMP:${payloadStamp()}`,
  ...guardTicketLines(guardEnc),
].join("\n");

const { options } = resolveOptions({});
const payload = obfuscateRaw(buildSource(userCode), options);

const embedded = payload;

const online = getGuardPackage();

const artifacts = { bootstrap, ticket, payload, embedded, online };
for (const [name, text] of Object.entries(artifacts)) {
  const hits = MARKERS.filter((m) => text.includes(m));
  check(`${name}: no readable AntiTamper markers`, hits.length === 0, hits.join(", ") || `${text.length} bytes`);
}

{
  const joined = ticket.split("\n").filter((l) => l.startsWith("--SKGUARD:")).map((l) => l.slice(10)).join("");
  const cipher = base85Decode(joined, guardEnc.cipherLen);
  const plain = lzDecompress(aeadDecrypt(cipher, localShare, guardEnc.nonce, guardEnc.tag, guardAad(payloadStamp())), guardEnc.plainLen);
  check("guard ticket roundtrip decrypts to guard package", plain.toString("utf8") === getGuardPackage());
}

{
  const src = readFileSync(join(root, "assets", "antitamper.lua"), "utf8");
  check("antitamper.lua source carries no third-party brand", !new RegExp("lur" + "aph", "i").test(src));
}

{
  const RESKIN_DOMAIN = "luarmor" + ".fun";
  const { BOOTSTRAP_HEADER, generateLoaderCode } = await import(join(root, "shared", "loader.js"));
  const { addWatermark } = await import(join(root, "shared", "obfuscate.js"));
  const { WATERMARK } = await import(join(root, "shared", "watermark.js"));
  check("bootstrap starts with the DT one-line header", bootstrap.startsWith(BOOTSTRAP_HEADER) && BOOTSTRAP_HEADER === "--[==[SK]==]");
  check("bootstrap has no Luarmor presentation", !bootstrap.includes("Luarmor"));
  check("bootstrap has no reverted reskin domain", !bootstrap.includes(RESKIN_DOMAIN));
  const finished = addWatermark(embedded);
  check("finished output starts with the v2.0 watermark", finished.startsWith(WATERMARK + "\n"));
  check("finished output carries the v2.0 text and links", finished.includes("Obfuscated by DT//FUSCATOR v2.0") && finished.includes("https://discord.gg/dt-plaza") && finished.includes("https://obfuscator.jp"));
  check("finished output has no Luarmor-style block", !finished.includes("Luarmor V4 protected script."));
  const snippet = generateLoaderCode({ baseUrl: "https://sk-obfuscator-16865-9mn2i.puratya.com", scriptId: "0123456789abcdef01234567", key: "SK-PROBE-0000-0000" });
  check("snippet hides per-script loader file URL", !snippet.includes("/files/v4/loaders/"));
  check("snippet header is the JP header without host", snippet.startsWith("-- Protected by DT // FUSCATOR\n"));
  check("snippet has no reverted reskin domain", !snippet.includes(RESKIN_DOMAIN));
}

{
  const { renderLoaderPage } = await import(join(root, "shared", "loader.js"));
  const url = "https://sk-obfuscator-16865-9mn2i.puratya.com/files/v4/loaders/0123456789abcdef0123456789abcdef.lua";
  const page = renderLoaderPage(url);
  check("loader page carries the JP title", page.includes("<title>DT // FUSCATOR | Loadstring</title>"));
  check("loader page shows the per-script loadstring URL", page.includes(url) && page.includes("loadstring") && page.includes("HttpGet"));
  check("loader page uses the placeholder key only", page.includes('script_key = "KEY";') && !page.includes("--SKTOKEN") && !page.includes("--SKKEY") && !page.includes("script_key = \"DT-"));
  check("loader page snippet is the JP format", page.includes("-- Protected by DT // FUSCATOR [obfuscator.jp]"));
  check("loader page hint line points at the display domain", page.includes("Contents can not be displayed on browser • https://obfuscator.jp/"));
  check("loader page has no Luarmor presentation", !page.includes("Luarmor") && !page.includes("luarmor"));
  check("loader page doctype matches the original (no space)", page.startsWith("<!doctypehtml>"));
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
