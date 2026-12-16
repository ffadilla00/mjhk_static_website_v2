// Pure contract tests. No Supabase, Worker or network calls.
import fs from 'node:fs';
const sql=fs.readFileSync('supabase/tv/phase4fc1c4/01_install_controlled_activation_rpc.sql','utf8');
const html=fs.readFileSync('admin/tv-pilot-release.html','utf8');
const js=fs.readFileSync('admin/tv-pilot-release.mjs','utf8');
let pass=0,fail=0;
const t=(name,ok)=>{console.log(`[${ok?'PASS':'FAIL'}] ${name}`);ok?pass++:fail++;};
const old='2f91bb95-7002-448d-9ea4-2d96c3e0256b';
const scope=(item, pilotId)=>item.device_scope==='selected'&&item.pilotLinks===1&&item.allLinks===1&&item.target===pilotId;
const eligible=(item,{pilotId,sourceKey,sourceUrl,order,seconds})=>scope(item,pilotId)&&
  item.status==='draft'&&item.decision==='approved'&&item.active===false&&item.sourceKey===sourceKey&&
  item.sourceUrl===sourceUrl&&item.private===true&&item.sort_order===order&&item.duration_seconds===seconds;
const base={device_scope:'selected',pilotLinks:1,allLinks:1,target:'pilot',status:'draft',decision:'approved',active:false,
 sourceKey:'24:p1',sourceUrl:'https://supabase.co/report.jpg',private:true,sort_order:600,duration_seconds:20};
const exp={pilotId:'pilot',sourceKey:'24:p1',sourceUrl:base.sourceUrl,order:600,seconds:20};
t('approved page 1 accepted',eligible(base,exp));
t('approved page 2 accepted',eligible({...base,sourceKey:'24:p2',sort_order:602,duration_seconds:15},{...exp,sourceKey:'24:p2',order:602,seconds:15}));
t('unapproved excluded',!eligible({...base,decision:'staged'},exp));
t('other device excluded',!eligible({...base,target:'tv_masjid'},exp));
t('scope all denied',!eligible({...base,device_scope:'all'},exp));
t('multi-device links denied',!eligible({...base,allLinks:2},exp));
t('inactive file denied',!eligible({...base,private:false},exp));
t('wrong image version denied',!eligible({...base,sourceUrl:'https://supabase.co/old.jpg'},exp));
t('wrong page order denied',!eligible({...base,sort_order:601},exp));
t('wrong page duration denied',!eligible({...base,duration_seconds:15},exp));
t('already active not activated twice',!eligible({...base,active:true},exp));
t('already published not staged twice',!eligible({...base,status:'published'},exp));
t('SQL has no direct revision assignment',!sql.includes('SET desired_revision_id'));
t('SQL no global publish',!sql.includes('tv_admin_publish_config('));
t('SQL does not issue sync_now',!sql.includes('tv_admin_queue_pilot_sync_now'));
t('SQL cancel checks revision pointer',sql.includes('pilot_already_published_or_revision_changed'));
t('SQL checks current empty playlist',sql.includes('current_pilot_revision_has_playlist'));
t('UI has 3 explicit checks',html.includes('workerVerified')&&html.includes('simulatorReady')&&html.includes('pilotOnly'));
t('UI typed activation is mandatory',js.includes("$('typedConfirmation').value.trim() !== CONFIRM"));
t('UI fails closed if network drops',js.includes('Periksa Ulang, jangan klik berulang'));
t('UI no automated publish',!js.includes('tv_admin_publish_pilot_config'));
console.log(`SUMMARY TEST PASS=${pass} FAIL=${fail} RESULT=${fail?'FAIL':'CLEAN'}`);
if(fail)process.exitCode=1;
