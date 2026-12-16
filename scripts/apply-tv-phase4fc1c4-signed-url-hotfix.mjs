import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
const cwd = process.cwd();
const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rel = "worker-tv-mjhk/src/index.js";
const helperRel = "worker-tv-mjhk/src/signed-media-url.mjs";
const target = path.join(cwd,rel);
const helperTarget = path.join(cwd,helperRel);
const patched = path.join(pkg,"patches/phase4fc1c4-signed-url",rel);
const helperPatched = path.join(pkg,"patches/phase4fc1c4-signed-url",helperRel);
function normalized(b) {return b.toString("utf8").replace(/\r\n/g,"\n");}
function digest(s) {return crypto.createHash("sha256").update(s).digest("hex");}
if (!fs.existsSync(target) || !fs.existsSync(patched) || !fs.existsSync(helperPatched)) throw new Error("Missing Gateway source or unpacked patch. Extract ZIP at repository root.");
const original = fs.readFileSync(target);
const baseHash = "d5c1a7538373c0911db9e72405f643523d7d853ad89890ca25e9987886d94186";
const patchedHash = "a1874db2f19d5b12951d8fadea975d04bb526e0c77f7495f0cc10603bc7bc5c1";
const existingHash = digest(normalized(original));
if (existingHash !== baseHash && existingHash !== patchedHash) throw new Error("Gateway index.js differs from audited C1C.2 baseline. No changes made. Inspect existing edits before proceeding.");
const newIndex = fs.readFileSync(patched,"utf8");
const newHelper = fs.readFileSync(helperPatched);
if (digest(newIndex)!==patchedHash) throw new Error("Packaged index.js integrity failure");
if (fs.existsSync(helperTarget) && digest(fs.readFileSync(helperTarget))!==digest(newHelper)) throw new Error("Existing signed-media-url.mjs differs. No changes made.");
const toWrite = existingHash !== patchedHash || !fs.existsSync(helperTarget);
if (!toWrite) { console.log("[SKIP] Signed URL patch already installed"); process.exit(0); }
const backup = path.join(cwd,"audit-output/phase4fc1c4-signed-url-backup");
fs.mkdirSync(backup,{recursive:true});
const backupFile = path.join(backup,"index.js.before-signed-url-hotfix");
if (!fs.existsSync(backupFile)) fs.copyFileSync(target, backupFile);
if (existingHash !== patchedHash) {
  const eol = original.toString("utf8").includes("\r\n") ? "\r\n" : "\n";
  fs.writeFileSync(target,newIndex.replace(/\n/g,eol));
  console.log("[WRITE] "+rel+" (original EOL="+(eol==="\r\n"?"CRLF":"LF")+")");
}
if (!fs.existsSync(helperTarget)) {fs.writeFileSync(helperTarget,newHelper); console.log("[WRITE] "+helperRel);}
console.log("[SCOPE] Worker source only. No deploy, SQL, database, Player, playlist, or revision changes.");
console.log("NEXT: node scripts/verify-tv-phase4fc1c4-signed-url-hotfix.mjs");
