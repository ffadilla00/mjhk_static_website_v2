import fs from "node:fs";
import crypto from "node:crypto";
const digest=s=>crypto.createHash("sha256").update(s).digest("hex");
const root=process.cwd();
const js=fs.readFileSync(root+"/worker-tv-mjhk/src/index.js","utf8").replace(/\r\n/g,"\n");
const mod=fs.readFileSync(root+"/worker-tv-mjhk/src/signed-media-url.mjs","utf8");
let pass=0,fail=0;
function test(name,ok){if(ok){pass++;console.log("[PASS] "+name);}else{fail++;console.log("[FAIL] "+name);}}
test("Worker patch exact audited hash",digest(js)==="a1874db2f19d5b12951d8fadea975d04bb526e0c77f7495f0cc10603bc7bc5c1");
test("Helper hash matches package",digest(mod)==="afffe06bc0a0f85dd13704c1edae6f31017f10da0c1abd23ebb33f61fb0abdcc");
test("Worker imports safe normalizer",js.includes('import { normalizeSupabaseSignedUrl } from "./signed-media-url.mjs";'));
test("Worker signs only after entitlement",js.indexOf('maySignPilotMedia({')<js.indexOf('await signObject(env'));
test("Gateway media endpoint unchanged",js.includes('const mediaMatch = path.match('));
test("Worker rejects invalid signed URL",js.includes('new HttpError(502, "media_signed_url_invalid")'));
test("No unsafe URL concatenation fallback",!js.includes('`${env.SUPABASE_URL}${data.signedURL}`'));
test("No database writes in URL helper",!/fetch\s*\(|db\./.test(mod));
console.log(`SUMMARY PASS=${pass} FAIL=${fail} RESULT=${fail===0?"CLEAN":"FAIL"}`);
if(fail)process.exitCode=1;
