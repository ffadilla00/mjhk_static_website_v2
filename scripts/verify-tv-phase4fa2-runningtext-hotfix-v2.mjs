#!/usr/bin/env node
import fs from 'node:fs';
import process from 'node:process';
const base='supabase/tv/phase4fa2/03_install_running_text_hotfix_and_retry_rpc_v2.sql';
const sql=fs.readFileSync(base,'utf8');
const checks=[
 ['One pilot publisher definition', (sql.match(/CREATE OR REPLACE FUNCTION public\.tv_admin_publish_pilot_config\(/g)||[]).length===1],
 ['One guarded retry definition', (sql.match(/CREATE OR REPLACE FUNCTION public\.tv_admin_retry_failed_pilot_revision6\(/g)||[]).length===1],
 ['Canonical text mapping',sql.includes("'text', rt.text_content")],
 ['Canonical enabled mapping',sql.includes("'enabled', rt.active")],
 ['Remove legacy text_content from snapshot',sql.includes("- 'text_content' - 'active'")],
 ['Empty text guard',sql.includes('PILOT_RUNNING_TEXT_EMPTY')],
 ['Admin guard present on retry', sql.includes('IF NOT public.is_mjhk_admin() THEN')],
 ['Locked pilot code',sql.includes("MJHK-6A1CCCFD7F842D6F")],
 ['Revision six exact UUID lock',sql.includes('3009bb30-31c9-442e-9793-9e97ac091759')],
 ['Expected prior desired CAS',sql.includes('desired_revision_id = p_expected_revision_id')],
 ['Retry under same transaction',sql.includes('v_result := public.tv_admin_publish_pilot_config(')],
 ['Replacement targeted by id',sql.includes('WHERE id = v_target.id')],
 ['Global active read-only guard',sql.includes('GLOBAL_PUBLICATION_ALREADY_ACTIVE')],
 ['Authenticated grant for retry',sql.includes('GRANT EXECUTE ON FUNCTION public.tv_admin_retry_failed_pilot_revision6')],
 ['No global publisher calls',!sql.includes('public.tv_admin_publish_config(')],
 ['No update to global publication pointer',!/UPDATE\s+public\.tv_publication_state/i.test(sql)],
 ['One transaction install',sql.includes('BEGIN;') && sql.trim().endsWith('COMMIT;')],
];
let pass=0;
for(const [name,ok] of checks){console.log(`[${ok?'PASS':'FAIL'}] ${name}`);if(ok)pass++;}
console.log(`SUMMARY PASS=${pass} FAIL=${checks.length-pass} RESULT=${pass===checks.length?'CLEAN':'FAIL'}`);
if(pass!==checks.length) process.exitCode=1;
