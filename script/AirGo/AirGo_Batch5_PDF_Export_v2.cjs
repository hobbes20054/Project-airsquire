'use strict';

/*
 * AirGo QA assignment — Batch 5 v2: PR-069 cancel + PR-071 offline download.
 * Run: node --env-file="../.env.local" AirGo_Batch5_PDF_Export_v2.cjs --only=PR-069,PR-071 --manual-review --continue-on-blocked
 * Reuses existing PR-048 QA collection and a unique completed report. No new
 * reports, emails, collections, edits or deletions for PR-069/071.
 * Network emulation is scoped to the temporary Playwright browser context.
 * PR-057 is retained as opt-in only, with explicit generation authorization.
 * Optional --collection=QA_B4_<timestamp>_<token>_048 and --report-title="exact title".
 * --self-test validates decision logic only; AirGo live run must be done locally.
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const readline = require('node:readline/promises');
const { Writable } = require('node:stream');
const RUNNER_VERSION = '2.0-batch5-cancel-and-download-recovery';
const AIRGO_URL = 'https://airgo.airsquire.ai/';
const BASE = ['2021-03-10','2026-04-10'];
const L3='Office BLK D Level 3', L2='Office BLK D Level 2';
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const IDS=['PR-057','PR-069','PR-071'];
const DESC={'PR-057':'Handle repeated report confirmation during generation','PR-069':'Cancel report generation before submission','PR-071':'Recover from network loss during PDF download'};
const mpat='Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec';
const pad=n=>String(n).padStart(2,'0');
const iso=(y,m,d)=>y+'-'+pad(m)+'-'+pad(d);
const clean=s=>String(s??'').replace(/[\w.+%-]+@[\w.-]+\.[A-Za-z]{2,}/g,'[email redacted]').trim();
function parseRange(s){
 const re=new RegExp('(\\d{1,2})\\s+('+mpat+')\\s*(\\d{4})?\\s*[-–—]\\s*(\\d{1,2})\\s+('+mpat+')\\s*(\\d{4})?','i');
 const m=String(s).match(re);
 if(!m || !(m[3]||m[6])) return null;
 const num=x=>MONTHS.findIndex(a=>a.toLowerCase()===x.toLowerCase())+1;
 let a= +(m[3]||m[6]),b= +(m[6]||m[3]);
 if(!m[3] && num(m[2])>num(m[5])) a--;
 if(!m[6] && num(m[5])<num(m[2])) b++;
 return [iso(a,num(m[2]),+m[1]),iso(b,num(m[5]),+m[4])];
}
function dateInText(t){
 const re=new RegExp('\\b(\\d{1,2})\\s+('+mpat+')\\s+(\\d{4})\\b','gi');
 return [...String(t).matchAll(re)].map(m=>iso(+m[3],MONTHS.findIndex(a=>a.toLowerCase()===m[2].toLowerCase())+1,+m[1]));
}
function eq(a,b){return !!a&&!!b&&a.length===b.length&&a.every((x,i)=>x===b[i]);}
function between(d,r){return d>=r[0]&&d<=r[1];}
function presetMatches(r,current){
 if(!r||r.length!==2||!r.every(Boolean))return false;
 const days=(Date.parse(r[1])-Date.parse(r[0]))/86400000;
 const yesterday=new Date(Date.parse(current)-86400000).toISOString().slice(0,10);
 return [current,yesterday].includes(r[1])&&[6,7].includes(days);
}
function verdict(status,observation,detail={}){return{status,observation,detail};}
class SetupError extends Error {}
function selfTest(){
 assert.equal(authLocation('https://auth.airsquire.ai/login?secret=hidden'),'auth.airsquire.ai');
 assert.equal(authLocation('https://user.example.com/path?secret=hidden'),'other HTTPS host');
 assert.equal(authLocation('about:blank'),'blank/loading');
 const retryState={sameEmailPage:true,liveOtherPages:0,otherFrames:0,passwordFields:0,emailFieldCount:1,emailButtonCount:1};
 assert.equal(retryEmailAllowed(retryState),true);
 for(const change of [{sameEmailPage:false},{liveOtherPages:1},{otherFrames:1},{passwordFields:1},{emailFieldCount:0},{emailButtonCount:2}])assert.equal(retryEmailAllowed({...retryState,...change}),false);
 assert.equal(manualOutcome('y'),'Pass');
 assert.equal(manualOutcome('n'),'Fail');
 assert.equal(manualOutcome('b'),'Blocked');
 assert.equal(manualOutcome('u'),'Review');
 assert.equal(isValidReview('yes'),true);
 assert.equal(isValidReview('random'),false);
 assert.deepEqual(parseRange('calendar 10 Mar 2021 – 10 Apr 2026'),BASE);
 assert.deepEqual(parseRange('10 Dec 2026 - 24 Dec'),['2026-12-10','2026-12-24']);
 assert.deepEqual(parseRange('28 Dec - 03 Jan 2027'),['2026-12-28','2027-01-03']);
 assert.equal(parseRange('No date selected'),null);
 assert.deepEqual(dateInText('1 8 10 Apr 2026 Office Block'),['2026-04-10']);
 assert.equal(between('2026-04-10',BASE),true);
 assert.equal(between('2026-04-11',BASE),false);
 assert.equal(eq(BASE,['2021-03-10','2026-04-10']),true);
 assert.equal(eq(null,BASE),false);
 assert.deepEqual(nextCalendarState({year:2026,month:11},'year',-1),{year:2025,month:11});
 assert.deepEqual(nextCalendarState({year:2026,month:0},'month',-1),{year:2025,month:11});
 assert.deepEqual(nextCalendarState({year:2026,month:11},'month',1),{year:2027,month:0});
 assert.equal(presetMatches(['2026-12-19','2026-12-25'],'2026-12-25'),true);
 assert.equal(presetMatches(['2026-12-18','2026-12-25'],'2026-12-25'),true);
 assert.equal(presetMatches(BASE,'2026-12-25'),false);
 assert.equal(uniqueDate('calendar 10 Apr 2026 down'),'2026-04-10');
 assert.equal(uniqueDate('10 Mar 2021 - 10 Apr 2026'),null);
 assert.equal(resolveMenuDay('27','Feb','2026'),'2026-02-27');
 assert.equal(resolveMenuDay('31','Feb','2026'),null);
 assert.equal(resolveMenuDay(null,'Feb','2026'),null);
 const opts=[{label:'Feb 2026, 09:33',date:null,time:'09:33'}];
 assert.equal(knownOption(opts,'2026-02-27').label,'Feb 2026, 09:33');
 assert.equal(knownOption([...opts,...opts],'2026-02-27'),null);
 const t={selection:'2026-02-27',before:{main:'2026-04-10'},after:{main:'2026-04-10',compare:'2026-02-27'}};
 assert.equal(transitionVerdict(t),null);
 assert.equal(transitionVerdict({...t,after:{main:'2026-02-27',compare:'2026-02-27'}}).status,'Fail');
 assert.equal(transitionVerdict({...t,selection:null}).status,'Blocked');
 const before={projectVisible:true,range:['2026-12-10','2026-12-25'],captureCount:1,cards:[{label:'First Level.pdf.png',dates:['2026-12-10']}]};
 const after={projectVisible:true,range:BASE,captureCount:11,cards:[{label:'10 Apr 2026 Office BLK D Level 3',dates:['2026-04-10']},{label:'19 Jun 2023 Office BLK D Level 2',dates:['2023-06-19']}]};
 assert.equal(dashboardRecognition(before),true);
 assert.equal(baselineReadiness(before).ready,false);
 assert.equal(baselineReadiness({...after,cards:[]}).ready,false);
 assert.equal(baselineReadiness(after).ready,true);
 assert.equal(baselineReadiness({...after,projectVisible:false}).ready,false);
 assert.equal(baselineReadiness({...after,captureCount:null}).ready,false);
 assert.equal(baselineReadiness({...after,cards:[...after.cards,after.cards[0]]}).ready,false);
 assert.equal(baselineReadiness({...after,cards:[{label:'Office BLK D Level 3',dates:['2026-02-27']}]}).ready,false);
 const title={x:216,y:18,width:130,height:26}, vp={width:1440,height:900};
 const top={x:555,y:22,width:136,height:18};
 const active={text:L3,box:top};
 const stale={text:L2,box:{x:458,y:583,width:138,height:18}};
 assert.deepEqual(activeHeaderFloors([active,stale],title,vp),[L3]);
 assert.deepEqual(activeHeaderFloors([{...active,text:'Office Block (Sales Demo) | '+L2},stale],title,vp),[L2]);
 assert.deepEqual(activeHeaderFloors([{...active,text:L2,exposed:false},active],title,vp),[L3]);
 assert.deepEqual(activeHeaderFloors([{...active,text:L2+' '+L3}],title,vp),[]);
 assert.equal(activeHeaderFloors([active,{...active,text:L2,box:{...top,x:700}}],title,vp).length,2);
 const detail={floorNames:[L3],expectedFloor:L3,expectedDate:'2026-04-10',captureDates:['2026-04-10'],expectedDateVisible:true,videoWalkVisible:true};
 assert.equal(floorMatches(detail),true);
 assert.equal(floorMatches({...detail,floorNames:[L2]}),false);
 assert.equal(floorMatches({...detail,floorNames:[L3,L2]}),false);
 assert.equal(floorMatches({...detail,captureDates:[]}),false);
 assert.equal(floorMatches({...detail,captureDates:['2023-06-19']}),false);
 assert.equal(floorMatches({...detail,videoWalkVisible:false}),false);
 const layout={split:[{x:104,y:20,width:213,height:25},{x:941,y:18,width:150,height:26}],single:[],
   main:[{x:96,y:76,width:76,height:22}],compare:[{x:776,y:76,width:98,height:22}]};
 assert.equal(modeFromLayout(layout,vp),'compare');
 assert.equal(modeFromLayout({...layout,split:[]},vp),'compare');
 assert.equal(modeFromLayout({split:[layout.split[1]],single:[{x:216,y:20,width:110,height:25}],main:[],compare:[]},vp),'single');
 const leftDate={date:'2026-04-10',box:{x:96,y:106,width:150,height:34}};
 const rightDate={date:'2026-04-10',box:{x:776,y:106,width:150,height:34}};
 const staleHeader={date:'2026-04-10',box:{x:680,y:20,width:120,height:25}};
 assert.equal(classifyDateControls([leftDate,rightDate,staleHeader],vp,true).valid,true);
 assert.deepEqual(classifyDateControls([rightDate,leftDate],vp,true).controls,[leftDate,rightDate]);
 assert.equal(classifyDateControls([leftDate,leftDate,rightDate],vp,true).valid,true);
 assert.equal(classifyDateControls([leftDate],vp,true).valid,false);
 assert.equal(classifyDateControls([leftDate,{...leftDate,date:'2026-02-27'},rightDate],vp,true).valid,false);
 assert.equal(classifyDateControls([leftDate,staleHeader],vp,false).valid,true);
 assert.equal(classifyDateControls([leftDate,rightDate],vp,false).valid,false);
 const feb=parseMenuCapture('27 Feb 2026, 09:33');
 const may=parseMenuCapture('16 May 2024, 15:45');
 assert.equal(feb.date,'2026-02-27');
 assert.equal(may.date,'2024-05-16');
 assert.equal(parseMenuCapture('27\nFeb 2026, 09:33\n8').date,'2026-02-27');
 assert.equal(parseMenuCapture('27Feb 2026, 09:33').date,'2026-02-27');
 assert.equal(parseMenuCapture('31 Feb 2026, 09:33'),null);
 assert.equal(parseMenuCapture('27 Feb 2026, 29:33'),null);
 assert.equal(parseMenuCapture('27 Feb 2026, 09:33 16 May 2024, 15:45'),null);
 assert.equal(captureIdentity(parseMenuCapture('Feb 2026, 09:33')),'2026-02-27');
 assert.equal(captureIdentity(parseMenuCapture('May 2024, 15:45')),'2024-05-16');
 assert.equal(captureIdentity(parseMenuCapture('May 2024, 17:45')),null);
 assert.equal(knownOption([feb,may],'2024-05-16').time,'15:45');
 assert.equal(knownOption([feb,feb],'2026-02-27'),null);
 assert.equal(captureMenuPattern().test('27 Feb 2026, 09:33'),true);
 assert.equal(captureMenuPattern().test('Feb 2026, 09:33'),true);
 const anchor={side:'compare',anchor:rightDate.box,viewport:vp};
 const row1={x:833,y:234,width:118,height:17},row2={x:833,y:285,width:124,height:17};
 assert.equal(menuBounds(row1,anchor),true);
 assert.equal(menuBounds(row2,anchor),true);
 assert.equal(menuBounds({...row1,x:145},anchor),false);
 assert.equal(menuBounds({...row1,y:28},anchor),false);
 const rows=mergeMenuRows([{option:feb,box:row1},{option:parseMenuCapture('Feb 2026, 09:33'),box:{...row1,x:852,width:90}},{option:may,box:row2}]);
 assert.equal(rows.length,2);
 assert.equal(rows[0].option.date,'2026-02-27');
 assert.equal(rows[1].option.date,'2024-05-16');
 assert.equal(sheetTrialReason(new Error('element intercepts pointer events')),'pointer-intercepted');
 assert.equal(sheetTrialReason(new Error('element is not stable')),'element-not-stable');
 assert.equal(sheetTrialReason(new Error('Timeout 25000ms exceeded')),'actionability-timeout');
 console.log('PASS: inherited dashboard, date, viewer and authentication regression checks and assisted verdict parsing. No AirGo live tests performed.');
}
// Self-test runs after all V2 declarations are initialized (see end of file).
if(process.argv.includes('--help')) {
 console.log('Run node --env-file="../.env.local" AirGo_Batch5_PDF_Export_v2.cjs --only=PR-069,PR-071 --manual-review --continue-on-blocked. Read-only report history, cancel without submission, existing PDF download, temporary browser-context offline mode. Optional --collection=QA_B4_<timestamp>_<token>_048 and --report-title="exact title". PR-057 is opt-in and still requires GENERATE approval. --self-test; --manual-login.');process.exit(0);
}
const loginOnly=process.argv.includes('--login-only');
const baselineOnly=process.argv.includes('--baseline-only');
if(loginOnly&&baselineOnly){console.error('Choose --login-only or --baseline-only, not both.');process.exit(2);}
if(loginOnly&&process.argv.includes('--manual-login')){console.error('--login-only verifies automatic login; do not combine it with --manual-login.');process.exit(2);}
const only=process.argv.find(x=>x.startsWith('--only='))?.slice(7).split(',');
if(only&&only.some(x=>!IDS.includes(x))){console.error('Unknown case ID in --only. Valid IDs: '+IDS.join(', '));process.exit(2);}
const selected=loginOnly||baselineOnly?[]:only?IDS.filter(x=>only.includes(x)):['PR-069','PR-071'];
if(!loginOnly&&!baselineOnly&&!selected.length){console.error('No valid batch case IDs selected.');process.exit(2);}
const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
const out=path.resolve(process.cwd(),'airgo-batch5-v2-'+stamp);
if(!process.argv.includes('--self-test'))fs.mkdirSync(out,{recursive:true});
const results=[], events=[];
let browser,context,page,rl,trace=false,caseID='SETUP',shotSeq=0;
let authentication={status:'Not Run'},setup={status:'Not Run',evidence:[]};
const log=(msg,detail)=>{const e={time:new Date().toISOString(),case:caseID,message:clean(msg)};if(detail!==undefined)e.detail=detail;events.push(e);console.log(e.case+' | '+e.message+(detail===undefined?'':' | '+JSON.stringify(detail)));};
function save(){
 const data={qaFixturePrefix:typeof qaRun==='string'?qaRun:null,suite:'AirGo Progress Reporting — Batch 5',runnerVersion:RUNNER_VERSION,runUtc:stamp,project:'AirGo 360 Live Demo',baseline:BASE,mode:loginOnly?'login-only':baselineOnly?'baseline-only':'batch',authentication,setup,
   legend:{Pass:'expected behaviour verified by automated assertions or explicit assisted review',Fail:'observable contradiction with expected behaviour',Review:'evidence collected; reviewer must decide',Blocked:'precondition or automation issue; no product failure inferred','Not Run':'not attempted after a runner/setup stop'},results,events};
 fs.writeFileSync(path.join(out,'execution-results.json'),JSON.stringify(data,null,2));
 const q=v=>'"'+String(v??'').replaceAll('"','""')+'"';
 fs.writeFileSync(path.join(out,'execution-results.csv'),[['Test Case ID','Description','Status','Actual result','Evidence files','Execution time UTC'],...results.map(r=>[r.id,DESC[r.id],r.status,r.observation,r.evidence.join('; '),r.time])].map(row=>row.map(q).join(',')).join('\r\n'),'utf8');
 const summary=['AirGo Progress Reporting — Batch 5','Runner: '+RUNNER_VERSION,'Run UTC: '+stamp,'Authentication: '+authentication.status,'Setup: '+setup.status,
   ...results.map(r=>r.id+' | '+r.status+' | '+r.observation),
   '', 'Review = manual verification required; Blocked = unavailable precondition or automation issue.',
   'No results are uploaded automatically. Review screenshots before sharing.'];
 fs.writeFileSync(path.join(out,'execution-summary.txt'),summary.join('\r\n'),'utf8');
}
async function shot(label){
 const name=caseID+'-'+pad(++shotSeq)+'-'+label+'.png';
 try{await page.screenshot({path:path.join(out,name),timeout:8000,animations:'disabled'});return name;}
 catch(e){log('Screenshot not captured: '+label,clean(e.message.split('\n')[0]));return null;}
}
async function visible(loc){let a=[];for(const x of await loc.all()) if(await x.isVisible().catch(()=>false)) a.push(x);return a;}
async function one(loc,why){
 const a=await visible(loc);
 if(a.length!==1)throw new SetupError(why+' — expected one visible control, found '+a.length);
 return a[0];
}
const btn=(n)=>page.getByRole('button',{name:n,exact:true});
const input=()=>page.getByRole('textbox',{name:'Select date',exact:true});
const apply=()=>btn('Apply');
async function filterButton(){
 const buttons=await visible(page.getByRole('button'));
 const found=[];
 for(const b of buttons){const t=clean(await b.innerText().catch(()=>''));if(parseRange(t)) found.push(b);}
 if(found.length===1)return found[0];
 const role=await visible(page.getByRole('button',{name:new RegExp('calendar.*\\d{1,2}\\s+('+mpat+')','i')}));
 const matching=[];
 for(const b of role){if(parseRange(await b.innerText().catch(()=>'')))matching.push(b);}
 if(matching.length===1)return matching[0];
 throw new SetupError('Could not uniquely locate the Progress Overview range filter; open project Dashboard and set baseline.');
}
async function dashboard(){
 // Page text is inspected only for a few known UI labels; it is not persisted.
 const body=await page.locator('body').innerText({timeout:10000});
 if(!/Progress Overview/i.test(body))throw new SetupError('Progress Overview is not visible. Open the AirGo 360 Live Demo Dashboard.');
 const f=await filterButton();const label=clean(await f.innerText());const range=parseRange(label);
 const cards=[];
 // Verified in the uploaded trace: the grid has 11 role=button cards with these classes.
 // Do not filter by words in sheet names; that omitted Deck Roof and Road and Drain.
 for(const b of await visible(page.locator('div[role="button"].cursor-pointer.rounded-2xl.text-left'))){
   const label=clean(await b.innerText().catch(()=>''));const dates=dateInText(label);
   const lines=label.split(/\n/).map(x=>x.trim()).filter(Boolean);
   cards.push({label,dates,key:lines.slice(-2).join(' | ')});
 }
 const empty=body.match(/\b(?:No sheets match your filters\.?|no (?:matching )?(?:data|results|records|sheets|captures)(?: found| available| yet)?|nothing to display|0 sheets)\b/i)?.[0]??null;
 const count=body.match(/\b(\d+)\s+sheets? with captures\b/i);
 const latest=body.match(/Latest capture\s+(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4})/i);
 return {range,label,cards,empty,projectVisible:/AirGo 360 Live Demo/i.test(body),captureCount:count?Number(count[1]):null,latestCapture:latest?dateInText(latest[1])[0]??null:null,officeVisible:/Office BLK D Level 3/i.test(body)};
}
function coverage(d){
 const keys=d.cards.map(c=>c.key);
 const dates=d.cards.flatMap(c=>c.dates);
 const full=Number.isInteger(d.captureCount)&&d.captureCount===d.cards.length&&
   d.cards.every(c=>c.key&&c.dates.length===1)&&new Set(keys).size===keys.length;
 const matching=full&&!!d.range&&dates.every(x=>between(x,d.range))&&
   (dates.length?d.latestCapture===dates.slice().sort().at(-1):!!d.empty);
 return {full,matching,count:d.captureCount,identified:d.cards.length,latest:d.latestCapture,
   duplicateKeys:keys.filter((k,i)=>keys.indexOf(k)!==i),outOfRange:d.range?dates.filter(x=>!between(x,d.range)):[]};
}
async function fullDashboard(timeout=16000){
 const end=Date.now()+timeout;
 let d=await dashboard();
 while(!coverage(d).matching&&Date.now()<end){
   await delay(350);d=await dashboard();
 }
 log('Dashboard card coverage',coverage(d));
 return d;
}
async function waitDashboard(){await page.getByText('Progress Overview',{exact:false}).first().waitFor({state:'visible',timeout:15000});}
async function waitDashboardReady(timeout=120000){
 await waitDashboard();
 const deadline=Date.now()+timeout;
 const loading=page.getByText('Fetching Data',{exact:true});
 let clearSince=0,seen=false;
 do{
   if((await visible(loading)).length){
     clearSince=0;
     if(!seen){log('Waiting for Fetching Data overlay to finish');seen=true;}
   }else{
     if(!clearSince)clearSince=Date.now();
     if(Date.now()-clearSince>=750){if(seen)log('Fetching Data overlay cleared');return;}
   }
   await delay(150);
 }while(Date.now()<deadline);
 throw new SetupError('Dashboard Fetching Data overlay did not settle within '+Math.round(timeout/1000)+' seconds.');
}

async function pickerFields(){
 const fields=await visible(input());
 if(fields.length!==2)throw new SetupError('Date picker is not open with exactly two date fields (found '+fields.length+'). Stopped rather than reopening it.');
 return fields;
}
async function openPicker(){
 const current=await visible(input());
 if(current.length===2)return current;
 if(current.length)throw new SetupError('Unexpected number of visible date inputs: '+current.length);
 log('Opening range picker once for the current scenario');
 await (await filterButton()).click({timeout:5000});
 // Do not retry the button click if the picker failed to open.
 await input().first().waitFor({state:'visible',timeout:5000});
 return pickerFields();
}
async function values(){return Promise.all((await pickerFields()).map(async x=>({value:await x.inputValue({timeout:2000}),readOnly:await x.evaluate(e=>e.readOnly),disabled:!(await x.isEnabled())})));}
async function waitPickerClosed(ms=1300){
 const end=Date.now()+ms;
 do{if((await visible(input())).length===0)return true;await page.waitForTimeout(100);}while(Date.now()<end);
 return false;
}
async function closePicker(){
 // If already closed, do nothing; previous version could flip a just-closed picker open again.
 if((await visible(input())).length===0)return;
 log('Closing range picker with Escape');
 await page.keyboard.press('Escape');
 if(await waitPickerClosed())return;
 // One observed-state retry only; avoid blind open/close cycling.
 log('Picker remained open after Escape; dismiss once via its range button');
 await (await filterButton()).click({timeout:5000});
 if(!(await waitPickerClosed()))throw new SetupError('Date picker did not close after one dismiss attempt. Runner stopped.');
}
// The supplied trace shows Ant Design's double-arrow buttons labelled super-prev-year /
 // super-next-year. The SINGLE arrows are misleadingly labelled prev-year / next-year,
 // but have the month-navigation CSS classes. Never infer the unit from the label alone.
const CAL_NAV = {
 year: {'-1':{label:'super-prev-year',cls:'.ant-picker-header-super-prev-btn'},'1':{label:'super-next-year',cls:'.ant-picker-header-super-next-btn'}},
 month:{'-1':{label:'prev-year',cls:'.ant-picker-header-prev-btn'},'1':{label:'next-year',cls:'.ant-picker-header-next-btn'}}
};
// Use the exact date-panel locator verified in the earlier live run.
// Ant's portalled wrapper can retain animation classes or pointer-events styles
// even when its visible children remain clickable. Avoid filtering by those internals.
const ALL_DATE_PANELS='.ant-picker-date-panel';
async function activeCalendarPanels(){
 return visible(page.locator(ALL_DATE_PANELS));
}
async function calendarDiagnostics(){
 const panels=await page.locator(ALL_DATE_PANELS).all().catch(()=>[]);
 const details=[];
 for(const panel of panels){
   // Collect only calendar UI metadata, not page HTML, cookies or credentials.
   const info=await panel.evaluate(e=>{
     const d=e.closest('.ant-picker-dropdown');
     const r=e.getBoundingClientRect();
     const style=getComputedStyle(e);
     return {classes:d?.className??null,display:style.display,visibility:style.visibility,
       pointerEvents:style.pointerEvents,wrapperPointerEvents:d?getComputedStyle(d).pointerEvents:null,
       width:Math.round(r.width),height:Math.round(r.height),
       year:e.querySelector('[aria-label="year panel"]')?.textContent?.trim()??null,
       month:e.querySelector('[aria-label="month panel"]')?.textContent?.trim()??null};
   }).catch(()=>null);
   if(info)details.push({...info,visible:await panel.isVisible().catch(()=>false)});
 }
 return details;
}
async function waitCalendarClosed(timeout=6000){
 const deadline=Date.now()+timeout;
 let clearSince=0;
 do{
   // Require the outgoing panel's leave animation to finish, not just pointer-events:none.
   if((await visible(page.locator(ALL_DATE_PANELS))).length===0){
     if(!clearSince)clearSince=Date.now();
     if(Date.now()-clearSince>=250)return;
   }else clearSince=0;
   await delay(75);
 }while(Date.now()<deadline);
 log('Calendar close diagnostics',await calendarDiagnostics());
 throw new SetupError('Previous date calendar did not fully close. No other date field or navigation control clicked.');
}
async function calendarState(){
 const panels=await activeCalendarPanels();
 if(panels.length!==1)return null;
 const panel=panels[0];
 const y=await visible(panel.getByRole('button',{name:'year panel',exact:true}));
 const m=await visible(panel.getByRole('button',{name:'month panel',exact:true}));
 if(y.length!==1||m.length!==1)return null;
 const year=+(clean(await y[0].innerText()).match(/\b\d{4}\b/)?.[0]);
 const label=clean(await m[0].innerText());
 const month=MONTHS.findIndex(x=>label.toLowerCase().includes(x.toLowerCase()));
 return year&&month>=0?{year,month,panel}:null;
}
function calendarLabel(s){return s?MONTHS[s.month]+' '+s.year:'no unique visible date panel';}
function nextCalendarState(current,unit,sign){
 if(unit==='year')return{year:current.year+sign,month:current.month};
 const n=current.year*12+current.month+sign;
 return{year:Math.floor(n/12),month:((n%12)+12)%12};
}
async function waitCalendarState(expected=null,timeout=6000){
 const deadline=Date.now()+timeout;
 let observed=null,lastKey=null,stableSince=0;
 do{
   observed=await calendarState();
   if(observed&&(!expected||(observed.year===expected.year&&observed.month===expected.month))){
     const key=observed.year+'-'+observed.month;
     if(key!==lastKey){lastKey=key;stableSince=Date.now();}
     if(Date.now()-stableSince>=250)return observed;
   }else{lastKey=null;stableSince=0;}
   await delay(75);
 }while(Date.now()<deadline);
 log('Calendar detection diagnostics',await calendarDiagnostics());
 throw new SetupError('Calendar state not confirmed'+(expected?': expected '+calendarLabel(expected):'')+
  ', observed '+calendarLabel(observed)+'. No further navigation clicks made.');
}
async function moveCalendar(current,unit,sign){
 current=await waitCalendarState(current);
 const expected=nextCalendarState(current,unit,sign);
 const control=CAL_NAV[unit][String(sign)];
 await pickerFields(); // Do not click into a dismissed picker.
 const arrow=await one(current.panel.locator(control.cls),'Calendar '+unit+' '+(sign<0?'back':'forward')+' arrow');
 const actualLabel=await arrow.getAttribute('aria-label');
 if(actualLabel!==control.label)throw new SetupError('Unexpected calendar arrow label: '+clean(actualLabel)+'. Stopped without clicking.');
 if(!(await arrow.isEnabled()))throw new SetupError('Calendar '+unit+' arrow is disabled.');
 log('Calendar '+unit+' '+calendarLabel(current)+' → '+calendarLabel(expected));
 try{await arrow.click({timeout:6000});} // Exactly one click, then observe the rendered panel.
 catch{throw new SetupError('Calendar '+unit+' arrow could not be clicked for '+calendarLabel(current)+' → '+calendarLabel(expected)+'. Stopped without retrying.');}
 return waitCalendarState(expected);
}
async function cellOf(date,panel){
 const candidates=await visible(panel.locator('td[title="'+date+'"],[role="cell"][title="'+date+'"],[role="cell"][aria-label="'+date+'"],[data-date="'+date+'"]'));
 if(candidates.length===1)return candidates[0];
 if(candidates.length>1)throw new SetupError('More than one visible exact calendar cell for '+date+'.');
 const role=await visible(panel.getByRole('cell',{description:date,exact:true}));
 return role.length===1?role[0]:null;
}
async function selectDate(index,date){
 const target=new Date(date+'T00:00:00Z');
 await waitCalendarClosed();
 const fields=await pickerFields();
 if(!Number.isFinite(target.getTime()))throw new SetupError('Invalid runner date: '+date);
 log('Selecting '+(index===0?'start':'end')+' date '+date);
 await fields[index].click({timeout:5000});
 let state=await waitCalendarState();
 log('Active '+(index===0?'start':'end')+' calendar confirmed: '+calendarLabel(state));
 let cell=await cellOf(date,state.panel);
 if(!cell){
  const yearDistance=target.getUTCFullYear()-state.year;
  if(Math.abs(yearDistance)>20)throw new SetupError('Date year unexpectedly far from target.');
  for(let i=0;i<Math.abs(yearDistance);i++){
   state=await moveCalendar(state,'year',Math.sign(yearDistance));
  }
  // Use a relative month distance to account for year rollover, rather than relying on labels.
  const monthDistance=(target.getUTCFullYear()-state.year)*12+target.getUTCMonth()-state.month;
  if(Math.abs(monthDistance)>11)throw new SetupError('Unexpected month distance after year navigation.');
  for(let i=0;i<Math.abs(monthDistance);i++){
   state=await moveCalendar(state,'month',Math.sign(monthDistance));
  }
  cell=await cellOf(date,state.panel);
 }
 if(!cell)throw new SetupError('Exact calendar cell not found: '+date+'; no guessed day clicked.');
 const disabled=await cell.evaluate(e=>!!e.closest('[aria-disabled=true],[disabled],.ant-picker-cell-disabled,.ant-calendar-disabled-cell')||getComputedStyle(e).pointerEvents==='none');
 if(disabled){log('Requested date explicitly disabled: '+date);return {chosen:false,disabled:true,date};}
 await cell.click({timeout:5000});
 // Verify the visible date field, because a click alone does not establish a selection.
 const deadline=Date.now()+3500;
 let actual=null;
 do{
   const inputs=await visible(input());
   if(inputs.length===2){
     actual=await inputs[index].inputValue({timeout:1000}).catch(()=>null);
     if(dateInText(actual??'').includes(date)||actual===date){
       log('Selected exact calendar cell '+date);
       // Selecting a day closes this date's calendar; the outer Custom Range stays open.
       await waitCalendarClosed();
       const retained=await (await pickerFields())[index].inputValue({timeout:2000});
       if(!dateInText(retained).includes(date)&&retained!==date)
         throw new SetupError('Selected date changed after the calendar closed.');
       log('Date calendar closed; selected value retained.');
       return {chosen:true,disabled:false,date};
     }
   }
   await delay(100);
 }while(Date.now()<deadline);
 throw new SetupError('Date field did not confirm '+date+' after cell click (display: '+clean(actual??'not visible')+'). Stopped without reopening picker.');
}
async function applyPicker(){
 await pickerFields();
 const a=await one(apply(),'Apply button');
 if(!(await a.isEnabled()))return{clicked:false,disabled:true};
 log('Clicking Apply once');
 await a.click({timeout:5000});
 await waitDashboardReady(); // Wait for the actual interstitial, including delayed appearance.
 return{clicked:true,disabled:false};
}
async function setRange(r){
 await openPicker();
 // Set end first for an expanding interval; start first when moving the interval earlier.
 const old=(await dashboard()).range;
 const order=old && r[0]>old[1]?[1,0]:[0,1];
 const chosen=[];
 for(const i of order){
   const fields=await pickerFields();
   const existing=await fields[i].inputValue({timeout:2000});
   if(dateInText(existing).includes(r[i])||existing===r[i]){
     log('Date already selected: '+r[i]);chosen.push({chosen:true,disabled:false,date:r[i],unchanged:true});continue;
   }
   const choice=await selectDate(i,r[i]);chosen.push(choice);if(!choice.chosen)break;
 }
 if(chosen.some(x=>!x.chosen)){await closePicker();return {chosen,apply:{disabled:true,clicked:false},dashboard:await dashboard()};}
 const applied=await applyPicker();
 const d=await dashboard();
 if((await visible(input())).length)await closePicker();
 return{chosen,apply:applied,dashboard:d};
}
async function baseline(){
 if((await visible(input())).length)await closePicker();
 const initial=await dashboard();
 if(!eq(initial.range,BASE)){
   const r=await setRange(BASE);
   if(!r.apply.clicked&&!eq(r.dashboard.range,BASE))throw new SetupError('Baseline range was not applied; actual label: '+r.dashboard.label);
 }
 // Do not re-click Apply or trust an immediate post-click snapshot. The SPA may still
 // be refreshing cards after the range label changes.
 return await confirmBaseline();
}

const APR='2026-04-10', FEB='2026-02-27', MAY='2024-05-16';
const reviewLive=process.argv.includes('--manual-review');
let homeURL, baselineCardDates={}, floorEntries=0;
const cardLocator=()=>page.locator('div[role="button"].cursor-pointer.rounded-2xl.text-left');
const captureButton=()=>page.getByRole('button',{name:/10:26.*10 Apr/i});
const splitButton=()=>page.getByRole('button',{name:/Split Screen Compare/i});
const heading=(name)=>page.getByText(name,{exact:true});
async function checkEventually(fn,why,timeout=20000){
 const deadline=Date.now()+timeout;let last;
 do{try{last=await fn();if(last)return last;}catch(e){if(page?.isClosed())throw e;}await delay(350);}while(Date.now()<deadline);
 throw new SetupError(why);
}
async function screenshot(ev,label){const p=await shot(label);if(p)ev.push(p);return p;}
async function hasTextExact(s){return (await visible(heading(s))).length>0;}
async function hasDetail(){return (await topLabelBoxes('Sheet Details',100)).length===1&&(await visible(btn('Back'))).length===1;}
async function hasCompare(){return (await viewerModeEvidence()).mode==='compare';}
async function hasSingle(){return (await viewerModeEvidence()).mode==='single';}
function dashboardRecognition(d){
 // Use the working Batch 1 dashboard reader (Progress Overview body text + unique
 // range button) and project/capture summary, not a brittle exact-text tab locator.
 return !!d&&d.projectVisible===true&&Array.isArray(d.range)&&d.range.length===2
   &&Number.isInteger(d.captureCount)&&d.captureCount>=0;
}
function baselineReadiness(d){
 const recognized=dashboardRecognition(d);
 const l3=(d?.cards||[]).filter(c=>c.label.includes('Office BLK D Level 3'));
 const l2=(d?.cards||[]).filter(c=>c.label.includes('Office BLK D Level 2'));
 return {
   recognized,rangeMatches:eq(d?.range,BASE),range:d?.range??null,
   captureCount:d?.captureCount??null,identifiedCards:d?.cards?.length??0,
   level3Matches:l3.length,level3Date:l3.length===1?l3[0].dates?.[0]??null:null,
   level2Matches:l2.length,level2Date:l2.length===1?l2[0].dates?.[0]??null:null,
   ready:recognized&&eq(d?.range,BASE)&&d.captureCount>0
       &&l3.length===1&&l3[0].dates?.length===1&&l3[0].dates[0]==='2026-04-10'
 };
}
async function isDashboard(){
 if(!trustedAirGoPage(page))return false;
 try{return dashboardRecognition(await dashboard());}catch{return false;}
}
async function confirmBaseline(timeout=45000){
 if(!trustedAirGoPage(page))throw new SetupError('Dashboard verification: unexpected origin (not airgo.airsquire.ai).');
 log('Verifying applied dashboard range and target sheet cards');
 const deadline=Date.now()+timeout;
 let stableSince=0,previousKey=null,last=null,lastProblem=null,previousLog=null;
 do{
   try{
     const d=await dashboard();
     const check=baselineReadiness(d);
     const fetching=(await visible(page.getByText('Fetching Data',{exact:true}))).length>0;
     const pickerOpen=(await visible(input())).length>0;
     last={...check,fetching,pickerOpen};
     const key=JSON.stringify(last);
     if(key!==previousLog){log('Dashboard readiness',last);previousLog=key;}
     if(check.ready&&!fetching&&!pickerOpen){
       if(key!==previousKey){stableSince=Date.now();previousKey=key;}
       if(Date.now()-stableSince>=1200){
         log('Dashboard baseline and Level 3 capture confirmed',last);
         return d;
       }
     }else{stableSince=0;previousKey=null;}
     lastProblem=null;
   }catch(e){
     if(page?.isClosed())throw new SetupError('Dashboard page closed before baseline verification.');
     lastProblem=e instanceof SetupError?clean(e.message):'Dashboard not yet readable.';
     stableSince=0;previousKey=null;
     if(lastProblem!==previousLog){log('Waiting for dashboard: '+lastProblem);previousLog=lastProblem;}
   }
   await delay(400);
 }while(Date.now()<deadline);
 throw new SetupError('Dashboard baseline not ready within '+Math.round(timeout/1000)+' seconds. '+(lastProblem||JSON.stringify(last)));
}
async function waitDetail(){await checkEventually(hasDetail,'Sheet Details and its Back control were not visible.',45000);}
async function matchingCard(floor){
 const matches=cardLocator().filter({has:page.getByText(floor,{exact:true})});
 return await one(matches,'Dashboard sheet '+floor);
}
// Only the active top-row breadcrumb is authoritative. Dashboard card names
// can remain mounted in the SPA while Sheet Details is displayed.
function activeHeaderFloors(candidates,title,viewport){
 if(!title||!viewport)return [];
 const center=title.y+title.height/2;
 const found=new Set();
 for(const c of candidates){
   const b=c.box;
   if(!b||c.exposed===false||b.width<=0||b.height<=0||b.x<title.x+title.width-6
     ||b.x+b.width>viewport.width||Math.abs(b.y+b.height/2-center)>30
     ||b.height>66||b.width>Math.min(650,viewport.width*.6))continue;
   const t=String(c.text||'').replace(/\s+/g,' ').trim();
   if(t.length>160)continue;
   const names=[L3,L2].filter(n=>t.includes(n));
   // A combined breadcrumb is acceptable; a container with both floors is not.
   if(names.length===1)found.add(names[0]);
 }
 return [...found];
}
async function exposedBox(loc){
 try{
   return await loc.evaluate(e=>{
     const r=e.getBoundingClientRect(),style=getComputedStyle(e);
     if(r.width<=0||r.height<=0||r.bottom<=0||r.right<=0||r.top>=innerHeight||r.left>=innerWidth
        ||style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0)return null;
     const x=Math.min(innerWidth-1,Math.max(0,r.left+r.width/2));
     const y=Math.min(innerHeight-1,Math.max(0,r.top+r.height/2));
     const hit=document.elementFromPoint(x,y);
     const exposed=!!hit&&(e===hit||e.contains(hit)||(hit.contains(e)&&hit.getBoundingClientRect().height<=r.height+28&&hit.getBoundingClientRect().width<=r.width+100));
     if(!exposed)return null;
     return {x:r.left,y:r.top,width:r.width,height:r.height};
   },undefined,{timeout:2000});
 }catch{return null;}
}
async function topLabelBoxes(name,limit=220){
 const found=[];
 for(const l of await visible(heading(name))){
   const b=await exposedBox(l);
   if(b&&b.y>=0&&b.y<limit)found.push(b);
 }
 return found;
}
async function detailContext(floor,expectedDate){
 const titles=await topLabelBoxes('Sheet Details',100);
 if(titles.length!==1)return null;
 const vp=page.viewportSize()||await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
 const candidates=[];
 for(const l of await visible(page.getByText(/Office BLK D Level [23]/))){
   const box=await exposedBox(l);
   if(box)candidates.push({text:clean(await l.innerText({timeout:2000}).catch(()=>'')),box});
 }
 const floorNames=activeHeaderFloors(candidates,titles[0],vp);
 // Dates must come from the visible, dated Video Walk result, not the
 // page body, date-range filter or bottom timeline.
 const walks=await topLabelBoxes('Video Walk',250);
 const dates=[];
 for(const b of await visible(page.getByRole('button',{name:/\d{1,2}:\d{2}.*\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i}))){
   const box=await exposedBox(b);
   if(!box||!walks.some(w=>box.x>=w.x-30&&box.y>=w.y+w.height-5&&box.y<vp.height*.84))continue;
   const label=clean(await b.innerText({timeout:2000}).catch(()=>''));
   if(/\b\d{1,2}:\d{2}\b/.test(label))dates.push(...dateInText(label));
 }
 const captureDates=[...new Set(dates)].sort();
 return {floorNames,expectedFloor:floor,expectedDate,captureDates,
   expectedDateVisible:captureDates.includes(expectedDate),videoWalkVisible:walks.length>0};
}
async function waitDetailContext(floor,expectedDate){
 const deadline=Date.now()+45000;
 let last=null,lastKey=null,stableSince=0,logged=null;
 do{
   last=await detailContext(floor,expectedDate).catch(()=>null);
   const key=JSON.stringify(last);
   if(key!==logged){log('Active detail readiness',last);logged=key;}
   if(last&&last.floorNames.length===1&&last.captureDates.length&&last.videoWalkVisible){
     if(key!==lastKey){lastKey=key;stableSince=Date.now();}
     // Allow a stale breadcrumb/card time to settle before reporting a real mismatch.
     const wait=floorMatches(last)?1200:4500;
     if(Date.now()-stableSince>=wait)return last;
   }else{stableSince=0;lastKey=null;}
   await delay(350);
 }while(Date.now()<deadline);
 throw new SetupError('Active Sheet Details breadcrumb or dated Video Walk card could not be uniquely verified. Last observation: '+JSON.stringify(last));
}
// These diagnostic categories avoid logging arbitrary DOM text or page URLs.
function sheetTrialReason(e){
 const message=String(e?.message||'');
 if(/intercepts pointer events/i.test(message))return 'pointer-intercepted';
 if(/not stable/i.test(message))return 'element-not-stable';
 if(/not visible/i.test(message))return 'element-not-visible';
 if(/not enabled/i.test(message))return 'element-not-enabled';
 if(/detached|not attached/i.test(message))return 'element-detached';
 return /timeout/i.test(message)?'actionability-timeout':'locator-error';
}
async function sheetTitlePreflight(floor,timeout){
 await checkEventually(isDashboard,'Progress Overview is not in view.');
 await waitDashboardReady();
 const card=await checkEventually(async()=>{const a=await visible(cardLocator().filter({has:page.getByText(floor,{exact:true})}));return a.length===1?a[0]:null;},'Unique dashboard card not found for '+floor);
 const dates=dateInText(clean(await card.innerText()));
 if(dates.length!==1)throw new SetupError('Could not establish expected latest date for '+floor+' from the actual dashboard card.');
 const titles=await visible(card.getByText(floor,{exact:true}));
 if(titles.length!==1)throw new SetupError('Dashboard sheet title was not unique: '+floor);
 const target=titles[0];
 log('Waiting for dashboard sheet actionability',{floor,target:'sheet title',timeout});
 try{await target.click({trial:true,timeout});}
 catch(e){return {target,date:dates[0],trialError:sheetTrialReason(e)};}
 return {target,date:dates[0],trialError:null};
}
async function enterFloor(floor,ev){
 const firstEntry=floorEntries++===0;
 let ready=await sheetTitlePreflight(floor,firstEntry?8000:25000);
 if(ready.trialError){
   log('Sheet title preflight did not dispatch a click',{floor,reason:ready.trialError,firstEntry});
   await screenshot(ev,'dashboard-title-trial-blocked');
   // All four V5 blocks occurred on the first dashboard interaction after a
   // previous case. A fresh navigation recovered the next case each time.
   // Recovery is safe only before any sheet is opened in this case, because
   // Playwright trial:true does not click. Never reload an in-case Back flow.
   if(!firstEntry)throw new SetupError('Dashboard sheet was not actionable after in-case navigation: '+floor+'; '+ready.trialError);
   const expectedDate=ready.date;
   if(!homeURL||!trustedAirGoPage(page))throw new SetupError('No trusted dashboard recovery route for sheet preflight.');
   log('One fresh dashboard navigation before any actual sheet click; rechecking baseline and title.');
   await resetForNext(ev,true,'dashboard-preflight-recovered');
   ready=await sheetTitlePreflight(floor,25000);
   if(ready.date!==expectedDate)throw new SetupError('Dashboard capture changed during recovery for '+floor);
   if(ready.trialError)throw new SetupError('Dashboard sheet still not actionable after one fresh navigation: '+floor+'; '+ready.trialError);
   log('Sheet title preflight recovered',{floor,date:ready.date});
 }
 baselineCardDates[floor]=ready.date;
 log('Opening dashboard sheet once',{floor});
 try{await ready.target.click({timeout:25000,noWaitAfter:true});}
 catch(e){
   if(!(await hasDetail()))throw new SetupError('Dashboard sheet click could not be confirmed: '+floor+'; '+sheetTrialReason(e));
   log('Sheet Details visible after click timeout; verifying active context.');
 }
 await waitDetail();
 const info=await waitDetailContext(floor,ready.date);
 await screenshot(ev,floor===L3?'level-3-detail':'level-2-detail');
 log('Sheet detail context',info);return info;
}
function floorMatches(i){return !!i&&i.floorNames.length===1&&i.floorNames[0]===i.expectedFloor&&i.videoWalkVisible&&i.expectedDateVisible&&i.captureDates.includes(i.expectedDate);}
async function backOnce(){
 const back=await one(btn('Back'),'Back control');
 await back.click({timeout:8000});
}
async function returnViaBack(ev){
 const route=[];
 if(await hasCompare()){await toggleSplit(false,ev);route.push('Single viewer');}
 if(await hasSingle()){await backOnce();await waitDetail();route.push('Sheet Details');}
 if(await hasDetail()){await backOnce();await checkEventually(isDashboard,'Back from Sheet Details did not return to Progress Overview.');route.push('Progress Overview');}
 if(!(await isDashboard()))throw new SetupError('Cannot confirm dashboard after Back navigation.');
 await waitDashboardReady();
 await screenshot(ev,'dashboard-return');
 return route;
}
async function openWalk(ev){
 const info=await enterFloor(L3,ev);
 if(!floorMatches(info))throw new SetupError('Level 3 detail context differs from the known dashboard capture; inspect screenshot.');
 if(info.expectedDate!==APR)throw new SetupError('Recorded 10 Apr 2026 capture is not the latest Level 3 card on this project.');
 return await openDatedWalk(ev);
}
async function openDatedWalk(ev){
 const cap=await checkEventually(async()=>{
   const active=[];
   for(const b of await visible(captureButton()))if(await exposedBox(b))active.push(b);
   return active.length===1?active[0]:null;
 },'Unique exposed 10 Apr, 10:26 Video Walk result is not visible.',30000);
 const label=clean(await cap.innerText());
 if(!dateInText(label).includes(APR))throw new SetupError('Dated Video Walk card does not visibly confirm 10 Apr 2026.');
 // Let the preview settle, without requiring a particular image implementation.
 log('Waiting for dated Video Walk result actionability',{date:APR,time:'10:26'});
 const deadline=Date.now()+15000;
 await delay(1800);
 while(Date.now()<deadline){
   const loading=await cap.evaluate(e=>{
     const imgs=[...e.querySelectorAll('img')].filter(i=>i.clientWidth>=80&&i.clientHeight>=60);
     return imgs.some(i=>!i.complete||!i.naturalWidth)||!!e.querySelector('[aria-busy="true"],[role="progressbar"],.animate-spin');
   },undefined,{timeout:2000}).catch(()=>false);
   if(!loading)break;
   await delay(500);
 }
 await cap.click({trial:true,timeout:25000});
 await screenshot(ev,'selected-video-walk-result');
 log('Opening dated Video Walk once',{date:APR,time:'10:26'});
 try{await cap.click({timeout:25000,noWaitAfter:true});}
 catch(e){
   if(!(await hasSingle())&&!(await visible(btn('Open in Main View'))).length)
     throw new SetupError('Dated Video Walk click not confirmed: '+clean(e.message.split('\n')[0]));
   log('Viewer transition visible after click timeout; verifying viewer.');
 }
 await checkEventually(async()=>await hasSingle()||(await visible(btn('Open in Main View'))).length===1,'Video Walk viewer or Open in Main View did not appear.',45000);
 if(!(await hasSingle())){
   await (await one(btn('Open in Main View'),'Open in Main View')).click({timeout:8000});
   await checkEventually(hasSingle,'Virtual Site did not open.',45000);
 }
 const state=await readyViewer(false);
 await screenshot(ev,'single-view');
 return state;
}
function uniqueDate(t){const d=dateInText(t);return d.length===1&&!parseRange(t)?d[0]:null;}
function resolveMenuDay(day,month,year){
 const m=MONTHS.findIndex(x=>x.toLowerCase()===month.toLowerCase())+1;
 if(!m||!/^\d{1,2}$/.test(String(day)))return null;
 const id=iso(+year,m,+day);const ms=Date.parse(id);
 return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===id?id:null;
}
// Static pane labels can be pointer-events:none over a canvas. Their visual
// presence is a layout question, not a pointer hit-test (unlike click targets).
async function renderedBox(loc){
 try{return await loc.evaluate(e=>{
   const r=e.getBoundingClientRect(),s=getComputedStyle(e);
   if(r.width<=0||r.height<=0||r.bottom<=0||r.right<=0||r.top>=innerHeight||r.left>=innerWidth
   ||s.display==='none'||s.visibility==='hidden'||Number(s.opacity)===0)return null;
   for(let a=e.parentElement;a;a=a.parentElement){
     const p=getComputedStyle(a);
     if(p.display==='none'||p.visibility==='hidden'||Number(p.opacity)===0)return null;
   }
   return {x:r.left,y:r.top,width:r.width,height:r.height};
 },undefined,{timeout:2000});}catch{return null;}
}
async function renderedLabelBoxes(name){
 const found=[];
 for(const l of await visible(heading(name))){
   const b=await renderedBox(l);
   if(b&&!found.some(x=>Math.abs(x.x-b.x)<2&&Math.abs(x.y-b.y)<2))found.push(b);
 }
 return found;
}
function modeFromLayout(e,vp){
 const headingLeft=b=>b.y>=0&&b.y<60&&b.x<vp.width*.5&&b.height<=60;
 const split=e.split.some(headingLeft),single=e.single.some(headingLeft);
 const paneLabel=b=>b.y>=55&&b.y<210&&b.height<=75;
 const panes=e.main.some(b=>paneLabel(b)&&b.x<vp.width*.5)&&e.compare.some(b=>paneLabel(b)&&b.x>=vp.width*.5);
 // Prefer the explicit left-side title. Fall back to paired pane labels only
 // when the title is missing, never when a conflicting single title is visible.
 if(split&&!single)return 'compare';
 if(single&&!split&&!panes)return 'single';
 if(!single&&panes)return 'compare';
 return null;
}
async function viewerModeEvidence(){
 const vp=page.viewportSize()||await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
 const e={split:await renderedLabelBoxes('Split Screen Compare'),single:await renderedLabelBoxes('Virtual Site'),
   main:await renderedLabelBoxes('Main View'),compare:await renderedLabelBoxes('Compare View')};
 return {mode:modeFromLayout(e,vp),vp,labels:e};
}
function classifyDateControls(items,vp,compare){
 const dedup=[];
 for(const c of items){
   const b=c.box;
   if(!b||!c.date||b.y<55||b.y>=220||b.height>80||b.width<55||b.width>320
     ||b.x<0||b.x+b.width>vp.width+2)continue;
   if(dedup.some(x=>x.date===c.date&&Math.abs(x.box.x-b.x)<3&&Math.abs(x.box.y-b.y)<3))continue;
   dedup.push(c);
 }
 const left=dedup.filter(c=>c.box.x+c.box.width/2<vp.width*.5);
 const right=dedup.filter(c=>c.box.x+c.box.width/2>=vp.width*.5);
 // Do not pick nth(1) from a global list: identify independent visible panes.
 const valid=left.length===1&&(compare?right.length===1:right.length===0);
 return {valid,controls:valid?(compare?[left[0],right[0]]:[left[0]]):[],left,right};
}
async function inspectDateControls(compare,vp){
 const pattern=new RegExp('\\b\\d{1,2}\\s+(?:'+mpat+')\\s+\\d{4}\\b','i');
 const candidates=await visible(page.getByRole('button',{name:pattern}));
 const found=[];
 for(const b of candidates){
   const label=clean(await b.innerText({timeout:2000}).catch(()=>'')).replace(/\s+/g,' ');
   const date=uniqueDate(label);
   if(!date||/\b\d{1,2}:\d{2}\b/.test(label))continue;
   const box=await exposedBox(b);
   if(box)found.push({b,label,date,x:box.x,box});
 }
 return classifyDateControls(found,vp,compare);
}
async function dateControls(){
 const e=await viewerModeEvidence();
 if(!e.mode)return [];
 const d=await inspectDateControls(e.mode==='compare',e.vp);
 return d.valid?d.controls:[...d.left,...d.right].sort((a,b)=>a.x-b.x);
}
async function panoramaCanvases(vp){
 const found=[];
 // The application uses both tab-content canvases and pane canvases outside
 // that wrapper. Size, viewport intersection and hit-testing exclude mini-maps.
 for(const c of await visible(page.locator('canvas'))){
   const b=await renderedBox(c);
   if(!b||b.width<Math.min(320,vp.width*.23)||b.height<Math.min(350,vp.height*.4)
      ||b.y>vp.height*.5||b.x+b.width>vp.width+8)continue;
   const hit=await c.evaluate((e,box)=>{
     return [[.5,.42],[.7,.35],[.5,.65],[.3,.3]].some(([u,v])=>{
       const x=box.x+box.width*u,y=box.y+box.height*v;
       return x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&document.elementFromPoint(x,y)===e;
     });
   },b,{timeout:2000}).catch(()=>false);
   if(hit)found.push({c,b});
 }
 return found.sort((a,b)=>a.b.x-b.b.x);
}
async function viewerDiagnostics(compare){
 const e=await viewerModeEvidence();
 const d=await inspectDateControls(compare,e.vp);
 const canvases=await panoramaCanvases(e.vp);
 const floorBoxes=[];
 for(const b of await renderedLabelBoxes(L3)){
   // Active breadcrumb or lower mini-map title, not background dashboard card.
   if(b.y<60||b.y>e.vp.height*.55)floorBoxes.push(b);
 }
 const missingPat=/\b(?:no (?:matching|corresponding|nearby) (?:capture|viewpoint|image|video walk)(?:s)?(?: available| found)?|no capture(?:s)? available|no image available|capture not available)\b/i;
 let missingState=null;
 for(const l of await visible(page.getByText(missingPat))){
   const b=await renderedBox(l);
   if(!b||b.y<60||(compare&&b.x+b.width/2<e.vp.width*.5))continue;
   const t=clean(await l.innerText({timeout:2000}).catch(()=>''));
   const match=t.match(missingPat);
   if(match&&t.length<220){missingState=match[0];break;}
 }
 const summarize=items=>items.map(x=>({date:x.date,x:Math.round(x.box.x),y:Math.round(x.box.y)}));
 const modeOK=e.mode===(compare?'compare':'single');
 const diagnostic={expectedMode:compare?'compare':'single',observedMode:e.mode,modeOK,labels:Object.fromEntries(Object.entries(e.labels).map(([k,v])=>[k,v.map(b=>({x:Math.round(b.x),y:Math.round(b.y)}))])),
   dateControlsValid:d.valid,leftControls:summarize(d.left),rightControls:summarize(d.right),
   floorLabelCount:floorBoxes.length,canvasCount:canvases.length,missingState};
 // Date verification is intentionally independent of panorama rendering.
 // Visual checks remain Review until a human confirms screenshot evidence.
 const state=modeOK&&d.valid?{mode:e.mode,main:d.controls[0].date,compare:compare?d.controls[1].date:null,
   dateControls:summarize(d.controls),floorLabelCount:floorBoxes.length,floorLabelXs:floorBoxes.map(b=>Math.round(b.x)),
   canvasCount:canvases.length,missingState,visualVerificationRequired:true}:null;
 return {diagnostic,state};
}
async function viewerState(compare){return (await viewerDiagnostics(compare)).state;}
async function readyViewer(compare){
 const deadline=Date.now()+45000;
 let prev=null,last=null,stable=0,logged=null,error=null;
 do{
   let obs;
   try{obs=await viewerDiagnostics(compare);error=null;}
   catch(e){if(page?.isClosed())throw e;error=clean(e.message.split('\n')[0]);obs=null;}
   if(obs){
     last=obs.diagnostic;
     const key=JSON.stringify(last);
     if(key!==logged){log('Viewer readiness',last);logged=key;}
     if(obs.state){
       const stateKey=JSON.stringify([obs.state.mode,obs.state.main,obs.state.compare]);
       if(prev!==stateKey){prev=stateKey;stable=Date.now();}
       if(Date.now()-stable>=1800)return obs.state;
     }else{prev=null;stable=0;}
   }else{prev=null;stable=0;}
   await delay(350);
 }while(Date.now()<deadline);
 throw new SetupError('Viewer mode or independent date controls could not be verified. Last observation: '+JSON.stringify(last)+(error?' | '+error:''));
}
async function toggleSplit(on,ev){
 if(on?await hasCompare():await hasSingle())return readyViewer(on);
 const candidates=[];
 for(const b of await visible(splitButton()))if(await exposedBox(b))candidates.push(b);
 if(candidates.length!==1)throw new SetupError('Expected one exposed Split Screen Compare toggle; found '+candidates.length);
 const control=candidates[0];
 log('Toggling split once',{on});
 await control.click({trial:true,timeout:25000});
 await control.click({timeout:25000,noWaitAfter:true});
 const s=await readyViewer(on);await screenshot(ev,on?'split-view':'single-restored');log('Viewer mode changed',s);return s;
}
let activeDateMenu=null;
async function openDateMenu(side){
 const state=await viewerModeEvidence();
 const ds=state.mode==='compare'?(await inspectDateControls(true,state.vp)).controls:[];
 if(ds.length!==2)throw new SetupError('Expected two independent date controls before opening '+side+' date selector.');
 const i=side==='main'?0:1;
 if(ds[1].x-ds[0].x<150)throw new SetupError('Date controls are not visibly separated into left and right panes.');
 await ds[i].b.click({trial:true,timeout:25000});
 activeDateMenu={side,anchor:ds[i].box,viewport:state.vp};
 log('Opening pane date menu once',{side,date:ds[i].date,x:Math.round(ds[i].x)});
 await ds[i].b.click({timeout:25000,noWaitAfter:true});
 return ds[i].b;
}
// Menu rows may render the complete label "27 Feb 2026, 09:33" or
// the month/time string separately from the day. Match both, but never
// infer an unknown date from a month alone.
function captureMenuPattern(){
 return new RegExp('(?:'+mpat+')\\s*\\d{4}\\s*,\\s*\\d{1,2}:\\d{2}','i');
}
function parseMenuCapture(text){
 const normalized=String(text||'').replace(/\s+/g,' ').trim();
 const re=new RegExp('(?:\\b(\\d{1,2})\\s*)?('+mpat+')\\s*(\\d{4})\\s*,\\s*(\\d{1,2}):(\\d{2})\\b','gi');
 const matches=[...normalized.matchAll(re)];
 if(matches.length!==1)return null;
 const m=matches[0],month=MONTHS.find(x=>x.toLowerCase()===m[2].toLowerCase());
 if(+m[4]>23||+m[5]>59)return null;
 const day=m[1]||null,year=m[3],time=pad(+m[4])+':'+m[5];
 const date=day?resolveMenuDay(day,month,year):null;
 if(day&&!date)return null;
 return {label:m[0].trim(),day,month,year,time,date};
}
function captureIdentity(option){
 if(!option)return null;
 if(option.date)return option.date;
 // Previously observed, unique capture labels from the actual demo recording
 // and the latest Near Main screenshot. Only used if a row's day is split.
 const label=String(option.label||'').replace(/\s+/g,' ').trim();
 const known={'Apr 2026, 10:26':'2026-04-10','Feb 2026, 09:33':'2026-02-27','May 2024, 15:45':'2024-05-16'};
 const key=option.month&&option.year&&option.time?option.month+' '+option.year+', '+option.time:label;
 return known[key]||null;
}
function menuBounds(box,active,tab=false){
 if(!box||!active||!active.anchor||!active.viewport)return false;
 const a=active.anchor,v=active.viewport,mid=box.x+box.width/2;
 return box.width>0&&box.width<=410&&box.height>0&&box.height<=(tab?65:80)
   &&box.y>=a.y+a.height-6&&box.y<Math.min(v.height-10,a.y+580)
   &&box.x>=a.x-120&&box.x<=a.x+420
   &&(active.side==='compare'?mid>=v.width*.5:mid<v.width*.5);
}
function mergeMenuRows(items){
 const rows=[];
 for(const c of items){
   const match=rows.findIndex(x=>x.option.time===c.option.time&&x.option.month===c.option.month&&x.option.year===c.option.year
      &&(!x.option.date||!c.option.date||x.option.date===c.option.date)
      &&Math.abs((x.box.y+x.box.height/2)-(c.box.y+c.box.height/2))<13
      &&Math.abs(x.box.x-c.box.x)<180);
   if(match<0){rows.push(c);continue;}
   const existing=rows[match];
   if((!existing.option.date&&c.option.date)|| (!!existing.option.date===!!c.option.date&&c.box.width<existing.box.width))rows[match]=c;
 }
 return rows.sort((a,b)=>a.box.y-b.box.y);
}
async function collectMenuRows(){
 if(!activeDateMenu)return [];
 const found=[];
 const candidates=await visible(page.getByText(captureMenuPattern()));
 for(const loc of candidates){
   const box=await renderedBox(loc);
   if(!menuBounds(box,activeDateMenu))continue;
   const texts=await loc.evaluate(e=>{
     const base=[e.innerText,e.textContent].filter(Boolean).map(x=>x.trim()).filter(x=>x.length<=240);
     const parents=[];
     for(let p=e.parentElement,i=0;p&&i<3;p=p.parentElement,i++){
       const r=p.getBoundingClientRect();
       if(r.width>430||r.height>90)break; // Stop before the entire dropdown or pane.
       for(const t of [p.innerText,p.textContent])if(t&&t.trim().length<=220)parents.push(t.trim());
     }
     return {base,parents};
   },undefined,{timeout:2000}).catch(()=>null);
   if(!texts)continue;
   const parsed=texts.base.map(parseMenuCapture).filter(Boolean);
   let option=parsed.find(x=>x.date)||parsed[0];
   if(!option)continue;
   if(!option.date){
     const full=texts.parents.map(parseMenuCapture).filter(x=>x&&x.date&&x.month===option.month&&x.year===option.year&&x.time===option.time);
     const days=[...new Set(full.map(x=>x.date))];
     if(days.length===1)option={...option,day:full[0].day,date:full[0].date};
   }
   found.push({loc,box,option});
 }
 return mergeMenuRows(found);
}
async function menuOptions(){
 const rows=await collectMenuRows();
 return rows.map(({option,box})=>({...option,x:Math.round(box.x),y:Math.round(box.y)}));
}
async function menuTabs(){
 if(!activeDateMenu)return {all:[],near:[]};
 const scoped=async(pattern)=>{
   const result=[];
   for(const l of await visible(page.getByText(pattern))){
     const b=await renderedBox(l);
     if(menuBounds(b,activeDateMenu,true)&&b.y<activeDateMenu.anchor.y+115)result.push(l);
   }
   return result;
 };
 return {all:await scoped(/^All$/i),near:await scoped(/^Near Main(?:\s*\(\d+\))?$/i)};
}
async function menuOpen(){
 if(!activeDateMenu)return false;
 const t=await menuTabs();
 return !!(t.all.length||t.near.length||(await menuOptions()).length);
}
async function waitMenu(){
 const deadline=Date.now()+25000;let last=null;
 do{
   try{
     const a=await menuOptions();
     if(a.length){log('Pane date options',{side:activeDateMenu?.side,options:a});return a;}
     const tabs=await menuTabs();
     const key=JSON.stringify({side:activeDateMenu?.side,allTabs:tabs.all.length,nearMainTabs:tabs.near.length,
       visibleDateTextCandidates:(await visible(page.getByText(captureMenuPattern()))).length});
     if(key!==last){last=key;log('Date menu readiness',JSON.parse(key));}
   }catch(e){if(page?.isClosed())throw e;log('Date menu inspection error',clean(e.message.split('\n')[0]));}
   await delay(400);
 }while(Date.now()<deadline);
 throw new SetupError('No visible dated capture options could be identified in the viewer date menu. Last observation: '+last);
}
function knownOption(items,date,time){
 const a=items.filter(x=>captureIdentity(x)===date&&(!time||x.time===time));
 return a.length===1?a[0]:null;
}
async function closeDateMenu(control){
 // Click the already-open date selector once to dismiss, never reopen it.
 if(await menuOpen()){
   await control.click({timeout:5000});
   await checkEventually(async()=>!(await menuOpen()),'Date menu did not dismiss; no further menu clicks made.',6000);
 }
 activeDateMenu=null;
}
async function selectCompareDate(date,ev,{alternate=false}={}){
 const before=await readyViewer(true);
 if(!alternate&&before.compare===date)return {before,after:before,changed:false,selection:date};
 const control=await openDateMenu('compare');await screenshot(ev,'right-date-menu-opened');
 let options=await waitMenu();await screenshot(ev,'right-date-menu');
 function choose(items){
   if(!alternate)return knownOption(items,date);
   return [knownOption(items,date),knownOption(items,MAY),knownOption(items,FEB),knownOption(items,APR),
      ...items].find(x=>x&&captureIdentity(x)&&captureIdentity(x)!==before.compare)||null;
 }
 let option=choose(options);
 // Near Main lists suitable alternatives and may omit the main date. If a
 // specifically requested date is not here, inspect All once before blocking.
 if(!option){
   const tabs=await menuTabs();
   if(tabs.all.length===1&&tabs.near.length===1){
     const all=tabs.all[0];
     const tabState=await all.evaluate(e=>{
       const p=e.closest('[role=tab],button,[aria-selected]')||e;
       return p.getAttribute('aria-selected')||p.getAttribute('data-state')||'';
     },undefined,{timeout:2000}).catch(()=>'');
     if(tabState!=='true'&&tabState!=='active'){
       log('Requested capture not in displayed list; inspecting All once',{requested:date});
       await all.click({trial:true,timeout:10000});await all.click({timeout:10000,noWaitAfter:true});
       await delay(1000);await screenshot(ev,'right-date-menu-all');
       options=await waitMenu();option=choose(options);
     }
   }
 }
 if(!option){await closeDateMenu(control);return {before,after:before,changed:false,selection:null,options};}
 const target=captureIdentity(option);
 if(!target||target===before.compare){await closeDateMenu(control);return {before,after:before,changed:false,selection:null,options};}
 // Re-discover the actual visible row via the same tested parser, avoiding
 // exact-text mismatches when the day is in a different DOM node.
 const rows=await collectMenuRows();
 const matches=rows.filter(x=>captureIdentity(x.option)===target&&x.option.time===option.time);
 if(matches.length!==1)throw new SetupError('Dated compare option was not unique in the selected pane: '+option.label+' (found '+matches.length+').');
 log('Selecting compare capture once',{target,label:option.label,time:option.time});
 await matches[0].loc.click({trial:true,timeout:25000});
 await matches[0].loc.click({timeout:25000,noWaitAfter:true});
 await checkEventually(async()=>!(await menuOpen()),'Date dropdown did not close after selection.',12000);
 activeDateMenu=null;
 // Wait for requested date to appear if it will. Preserve actual mismatch as evidence after the full wait.
 let actual;try{actual=await checkEventually(async()=>{const s=await viewerState(true);return s?.compare===target?s:null;},'Compare date did not update.',18000);}catch{actual=await readyViewer(true);}
 await delay(2500);actual=await viewerState(true);if(!actual)throw new SetupError('Viewer date controls became unavailable after selection.');
 await screenshot(ev,'right-date-'+target);log('Right pane date selection',{target,before,after:actual});
 return {before,after:actual,changed:true,selection:target,options};
}
function transitionVerdict(x){
 if(!x.selection)return verdict('Blocked','No unique alternative capture date was available; date-change scenario not executed.',x);
 if(x.changed===false&&x.before.compare===x.selection)return verdict('Blocked','The selected right date was already active; no date change was exercised.',x);
 if(x.after.main!==x.before.main||x.after.compare!==x.selection)return verdict('Fail','After selecting the right-hand date, the displayed main or compare date does not match the expected independent selection.',x);
 return null;
}
async function prepareComparison(ev){
 const single=await openWalk(ev);
 if(single.main!==APR)throw new SetupError('Single viewer date is not 10 Apr 2026.');
 let split=await toggleSplit(true,ev);
 if(split.main!==APR)throw new SetupError('Opening split view did not retain the known main date; inspect the screenshot.');
 if(split.compare!==FEB){
   const x=await selectCompareDate(FEB,ev);if(!x.selection||x.after.main!==APR||x.after.compare!==FEB)throw new SetupError('Could not establish 10 Apr main / 27 Feb compare baseline.');
   split=x.after;
 }
 return split;
}
// Batch 4 — collection workflows. Mutations require explicit local authorization and
// are confined to unique, per-run QA names; no delete/edit of existing records.
const allowWrites=process.argv.includes('--allow-qa-writes');
const qaRun=stamp.replace(/[^0-9]/g,'')+'_'+require('node:crypto').randomBytes(3).toString('hex');
function fixtureName(id,kind='QA_B4'){
 const suffix=id.replace('PR-','');
 const name=kind==='unicode'?'QA_B4_'+qaRun+'_'+suffix+'_é_进度-!':kind+'_'+qaRun+'_'+suffix;
 ownName=name;log('Isolated test name',{name,kind});
 return name;
}
function isValidReview(value){return /^(?:y|yes|n|no|b|blocked|u)$/i.test(String(value).trim());}
function manualOutcome(value){return ({y:'Pass',yes:'Pass',n:'Fail',no:'Fail',b:'Blocked',blocked:'Blocked',u:'Review'})[String(value).trim().toLowerCase()]||'Review';}
function requireInteractive(writes=false){
 if(!reviewLive||!process.stdin.isTTY)throw new SetupError('Batch 5 requires an interactive terminal and --manual-review for reliable visual/data checks.');
 if(writes&&!allowWrites)throw new SetupError('This case creates isolated QA data. Re-run with --allow-qa-writes to authorize this test activity.');
}
async function guardedStep(ev,label,task){
 requireInteractive();
 console.log('\n'+caseID+' — '+task+'\nUse only the explicitly selected tester-owned QA collection; never edit/delete any collection. Do not retry a save after a timeout.');
 const answer=await prompt('When the exact step is complete, type d (done), b (blocked), or u (uncertain): ');
 await delay(650);await screenshot(ev,label);
 if(!/^d$/i.test(answer))throw new SetupError('Tester did not confirm '+label+'. No retry was attempted.');
 if(!trustedAirGoPage(page))throw new SetupError('Unexpected page origin after '+label+'.');
}
async function review(ev,question,detail,observation){
 requireInteractive();
 console.log('\n'+caseID+' — FINAL CHECK: '+question);
 let a;
 do {a=await prompt('Result [y=pass / n=fail / b=blocked / u=uncertain]: ');} while(!isValidReview(a));
 const notes=clean(await prompt('Actual observation (include counts/validation text where applicable; no secrets): '));
 await screenshot(ev,'manual-review');
 const status=manualOutcome(a);
 return verdict(status,observation+' Tester assessment: '+status+(notes?'; '+notes:'.'),{...detail,verification:'assisted manual review',manualReview:{status,notes}});
}
const collectCombo=()=>page.getByRole('combobox',{name:'Collections *',exact:true});
const nameInput=()=>page.getByRole('textbox',{name:'Enter collection name',exact:true});
async function uniqueVisible(loc){
 const results=[];
 for(const b of await visible(loc))if(await exposedBox(b))results.push(b);
 return results.length===1?results[0]:null;
}
async function waitControl(loc,timeout=5000){
 const limit=Date.now()+timeout;
 do{const match=await uniqueVisible(loc);if(match)return match;await delay(250);}while(Date.now()<limit);
 return null;
}
async function safeClick(loc,label){
 const control=await waitControl(loc);
 if(!control||!await control.isEnabled().catch(()=>false))return false;
 // Trial does not dispatch a click; if actual click throws, stop (never retry).
 try{await control.click({trial:true,timeout:3500});}
 catch(e){log(label+' not actionable during non-mutating preflight.');return false;}
 await control.click({timeout:8000});
 return true;
}
async function openAddDialog(ev,expand=true){
 const existing=await waitControl(collectCombo(),1000);
 if(!existing){
   const s=await readyViewer(true);
   if(s.main!==APR||s.compare!==FEB||s.missingState)throw new SetupError('Expected assignment split-screen dates were not established.');
   if(!await safeClick(btn('Collections'),'Collections menu')){
     await guardedStep(ev,'collections-menu-manual','Click Collections in the top bar to open its menu, but do not save.');
   }
   if(!await safeClick(btn('Add to Collection'),'Add to Collection menu')){
     await guardedStep(ev,'add-dialog-manual','Open Add to Collection from the menu. Do not save or create a collection.');
   }
 }
 if(!await waitControl(collectCombo(),4500)){
   await guardedStep(ev,'dialog-visible-manual','Confirm the Add to Collection dialog is open, with its two preview images and Collections selector.');
 }
 await screenshot(ev,'add-dialog');
 if(expand){
   if(!await waitControl(nameInput(),800)){
     if(!await safeClick(collectCombo(),'Collections selector')){
       await guardedStep(ev,'selector-manual','Expand Collections selector until Enter collection name is visible.');
     }
   }
   if(!await waitControl(nameInput(),4500))throw new SetupError('No unique exposed Enter collection name textbox; inspect screenshot. No write performed.');
   await screenshot(ev,'selector-open');
 }
}
async function fillName(ev,name){
 const input=await waitControl(nameInput());
 if(!input)throw new SetupError('Collection name input unavailable.');
 await input.fill(name,{timeout:8000});
 const observed=await input.inputValue({timeout:2000});
 await screenshot(ev,'name-entered');
 return observed;
}
async function attemptPlus(ev,name,{whitespace=false}={}){
 const plus=await waitControl(btn('plus'),1500);
 const enabled=plus?await plus.isEnabled().catch(()=>null):null;
 log('Plus state',{unique:!!plus,enabled});
 await screenshot(ev,'plus-before');
 if(plus&&enabled===false){
   await screenshot(ev,'plus-disabled');
   return {method:'disabled',enabled:false};
 }
 // Explicit tester control of actual writes; supported name-entry and menu
 // actions are automated. No guessed selectors or automatic save retries.
 requireInteractive(true);
 await guardedStep(ev,'plus-result',whitespace
   ?'If the plus button is enabled, click it ONCE to attempt the three-space name. If it is disabled, do not click. Record any validation and check that no blank/unidentifiable collection is created.'
   :'With the exact QA name '+name+' visible, click plus (+) ONCE if enabled. If validation prevents creation, capture it and do not retry. Do not click Add to Collection yet.');
 return {method:'tester-performed once or verified disabled',enabled};
}
async function chooseQA(ev,name){
 // Exact title recorded by prior codegen; fallback is manual exact-name selection.
 if(!await waitControl(nameInput(),800)){
   if(!await safeClick(collectCombo(),'Collections selector'))await guardedStep(ev,'expand-qa-selector','Expand the collection selector.');
 }
 const title=page.getByTitle(name,{exact:true});
 const option=page.getByRole('option',{name,exact:true});
 let chosen=await safeClick(title,'Unique QA collection title');
 if(!chosen)chosen=await safeClick(option,'Unique QA collection option');
 if(!chosen)await guardedStep(ev,'qa-selection-manual','Select ONLY the exact collection '+name+'. Do not click Add to Collection yet. If it is not uniquely identifiable, report blocked.');
 await screenshot(ev,'qa-selected');
}
async function addOnce(ev,name,label){
 requireInteractive(true);
 await guardedStep(ev,label,'Check the selected collection name is exactly '+name+' and previews show the intended comparison. Click Add to Collection ONCE. Wait until success/rejection is visible or the dialog closes. Do not retry.');
}
async function openOwnCollection(ev,name,label,instructions=''){
 await guardedStep(ev,label,'Open All Collections via the Collections sidebar/panel and select ONLY '+name+'. Let it finish loading. '+instructions);
}
async function startCompare(ev){
 const s=await prepareComparison(ev);
 if(s.mode!=='compare'||s.main!==APR||s.compare!==FEB||s.missingState||s.canvasCount<2)
   throw new SetupError('Both assignment comparison panes must be loaded before collection work.');
 await screenshot(ev,'comparison-ready');return s;
}
async function backToComparison(ev){
 await resetForNext(ev,true,'dashboard-for-next-view');
 floorEntries=0;
 return startCompare(ev);
}
async function createFixtureWithOne(ev,name){
 await startCompare(ev);
 await guardedStep(ev,'fixture-viewpoint','Confirm both panoramas show the SAME intended physical viewpoint (the initial corridor is fine) and dates Main 10 Apr 2026 / Compare 27 Feb 2026. Remember this identifiable scene; it is the first fixture item.');
 await openAddDialog(ev);
 const value=await fillName(ev,name);
 if(value!==name)throw new SetupError('QA fixture name could not be entered exactly.');
 const attempt=await attemptPlus(ev,name);
 if(attempt.method==='disabled')throw new SetupError('Valid unique QA fixture name cannot be created; required precondition unavailable.');
 await chooseQA(ev,name);
 await addOnce(ev,name,'fixture-save-one');
 await openOwnCollection(ev,name,'fixture-one-item','Verify exactly ONE comparison item with both correct previews and dates.');
 const check=await prompt('Does this isolated fixture have exactly one correct item? [y/n/u]: ');
 if(!/^y(es)?$/i.test(check))throw new SetupError('One-item fixture not established. Do not continue to the duplicate/persistence scenario.');
}
async function recordIdentity(ev,label,expectedCount){
 const count=await prompt('Enter the exact visible item count (or u if uncertain): ');
 const n=/^\d+$/.test(count)?Number(count):null;
 const metadata=clean(await prompt('Record the item viewpoints and Main/Compare dates/times; enter u if unavailable: '));
 await screenshot(ev,label);
 if(n===null||metadata==='u'||!metadata)throw new SetupError('Collection count/metadata not confirmed at '+label+'.');
 if(expectedCount!==null&&n!==expectedCount)throw new SetupError('Fixture requires '+expectedCount+' items; tester observed '+n+'.');
 return {count:n,metadata};
}
// V2: read-only discovery, scoped accessible selectors and single-dispatch writes.
// No guessed API calls, no raw network payloads, no retries after a dispatched write.
const hash = value => require('node:crypto').createHash('sha256').update(value).digest('hex');
const mayAssist = reviewLive && !!process.stdin.isTTY;
let ownName = null, lastWrite = null, lastPreview = null;
const qaName = name => typeof name==='string' && /^QA_(?:B4|Empty|DRAFT)_/.test(name) && name.includes(qaRun) && name===ownName;
function assertWrite(name, whitespace=false){
 if(!allowWrites)throw new SetupError('Add --allow-qa-writes to authorize unique QA test data.');
 if(!trustedAirGoPage(page))throw new SetupError('Unexpected origin; no write dispatched.');
 if(!qaName(name)&&!(whitespace&&caseID==='PR-039'&&name==='   '))throw new SetupError('Write target is not the exact current-run QA fixture.');
}
async function fallback(ev,label,task){
 await diagnostic(ev,label);
 if(!mayAssist)throw new SetupError(task+' Run with --manual-review to allow a targeted fallback.');
 await guardedStep(ev,label,task);
}
async function diagnostic(ev,label){
 // Record only the known workflow controls and structural hints, never form values,
 // auth data, image URLs, full DOM, or other collection titles.
 const data=await page.evaluate(()=>{
   const terms=/^\s*(Collections\s*\*?|Add to Collection|All Collections|Create New Collection|New Collection|Enter collection name|Remarks|Cancel|plus|(?:down\s+)?Export|Generate Report|\d+\s+(items?|comparisons?|results?)|No (items?|comparisons?|results?|data)(?: found)?|This collection is empty)\s*$/i;
   const nodes=Array.from(document.querySelectorAll('button,[role="button"],[role="combobox"],[role="menuitem"],[role="option"],input,[title],[aria-label],h1,h2,h3,span,div'));
   const out=[];
   for(const e of nodes){const r=e.getBoundingClientRect();if(!r.width||!r.height||r.bottom<=0||r.top>=innerHeight)continue;
     const labels=[e.getAttribute('aria-label'),e.getAttribute('placeholder'),e.getAttribute('title'),e.childElementCount<=1?e.innerText:null].filter(Boolean);
     const label=labels.find(t=>terms.test(t));if(!label)continue;
     const cls=typeof e.className==='string'?e.className.split(/\s+/).filter(x=>/^(ant-|sidebar-|collection-|sc-)/.test(x)).slice(0,6):[];
     out.push({tag:e.tagName,role:e.getAttribute('role'),label:label.trim(),classes:cls,disabled:e.disabled===true||e.getAttribute('aria-disabled')==='true',box:[Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]});
     if(out.length>=100)break;
   }return out;
 }).catch(()=>[]);
 log('Collection UI diagnostic: '+label,data);await screenshot(ev,label+'-diagnostic');
}
async function oneVisible(loc){const a=await visible(loc);return a.length===1?a[0]:null;}
async function firstUnique(locators,timeout=3500){
 const end=Date.now()+timeout;
 do{for(const l of locators){if(!l)continue;const a=await visible(l);if(a.length===1)return a[0];}await delay(160);}while(Date.now()<end);
 return null;
}
async function actionable(locators,timeout=4000){
 const end=Date.now()+timeout;
 do{for(const l of locators){if(!l)continue;const a=await visible(l);if(a.length!==1)continue;const c=a[0];if(!await c.isEnabled().catch(()=>false))continue;
   try{await c.click({trial:true,timeout:650});return c;}catch{/* preflight only */}
 }await delay(150);}while(Date.now()<end);
 return null;
}
async function clickControl(locators,label,timeout=4000){
 const c=await actionable(locators,timeout);if(!c)return false;
 log('Clicking verified control once: '+label);await c.click({timeout:8000});return true;
}
async function openModal(){
 const candidates=await visible(page.locator('[role="dialog"], .ant-modal-content'));
 // Prefer innermost modal content if both the enclosing role and body are visible.
 const good=[];
 for(const c of candidates){const t=await c.innerText().catch(()=>'');if(/Add to Collection/.test(t)&&/Remarks/.test(t)&&/Collections/.test(t))good.push(c);}
 if(good.length){const sizes=[];for(const c of good){const b=await c.boundingBox();if(b)sizes.push({c,area:b.width*b.height});}sizes.sort((a,b)=>a.area-b.area);return sizes[0]?.c||null;}
 const headings=await visible(page.getByText('Add to Collection',{exact:true}));
 for(const h of headings){if(await h.evaluate(e=>!!e.closest('button,[role=button]')).catch(()=>true))continue;const a=h.locator('xpath=ancestor::*[(.//input or .//*[@role="combobox"]) and contains(., "Remarks") and contains(., "Collections")][1]');if(await a.count()===1){const b=await a.boundingBox();if(b&&b.width<page.viewportSize().width*.95&&b.height>180)return a;}}
 return null;
}
function combos(scope=page){return [scope.locator('.ant-select-selector'),scope.getByRole('combobox',{name:/^Collections\s*\*?\s*$/i}),scope.getByRole('combobox')];}
function draftFields(){return [page.getByRole('textbox',{name:'Enter collection name',exact:true}),page.getByPlaceholder('Enter collection name',{exact:true})];}
async function draftField(timeout=3000){return firstUnique(draftFields(),timeout);}
async function selectedName(name){
 const m=await openModal();if(!m)return false;
 const exact=await visible(m.locator('.ant-select-selection-item').filter({hasText:new RegExp('^'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$')}));
 if(exact.length===1)return true;
 const titled=await visible(m.locator('.ant-select-selection-item').and(m.getByTitle(name,{exact:true})));if(titled.length===1)return true;
 const cs=await visible(m.getByRole('combobox'));
 for(const c of cs){const state=await c.evaluate(e=>({value:e.value||e.getAttribute('aria-valuetext')||'',expanded:e.getAttribute('aria-expanded'),selected:e.closest('.ant-select')?.querySelector('.ant-select-selection-item')?.textContent?.trim()})).catch(()=>null);if(state&&((state.value===name&&state.expanded!=='true')||state.selected===name))return true;}
 // Ant variants can render the selected value as plain text rather than selection-item.
 if(!await draftField(100)){
   const controls=await visible(m.locator('.ant-select, [role="combobox"]'));
   for(const control of controls){
     const exact=await visible(control.getByText(name,{exact:true}));
     if(exact.length===1)return true;
   }
 }
 return false;
}
async function openSelector(ev){
 if(await draftField(250))return;
 const m=await openModal();if(!m)throw new SetupError('Add to Collection dialog is not confirmed.');
 if(!await clickControl(combos(m),'Collections selector'))await fallback(ev,'selector-manual','Expand the Collections selector (do not create or save).');
 if(!await draftField(4500))throw new SetupError('Name textbox not visible after expanding selector.');
 await screenshot(ev,'selector-open');
}
async function collectionDialog(ev,expand=true){
 if(!await openModal()){
   const s=await readyViewer(true);if(s.main!==APR||s.compare!==FEB||s.missingState)throw new SetupError('Comparison baseline not confirmed.');
   if(!await clickControl([btn('Collections'),page.getByRole('button',{name:/^Collections$/i})],'Collections menu'))await fallback(ev,'collections-menu','Open Collections in the viewer; do not save.');
   if(!await clickControl([btn('Add to Collection'),page.getByRole('menuitem',{name:'Add to Collection',exact:true}),page.getByText('Add to Collection',{exact:true})],'Add to Collection menu'))await fallback(ev,'add-dialog','Open Add to Collection; do not create or save.');
 }
 try{await checkEventually(openModal,'Dialog detection timed out.',5000);}catch{await fallback(ev,'dialog-detection','Open the Add to Collection dialog; do not create or save.');if(!await openModal())throw new SetupError('Cannot confirm modal scope; no write performed.');}
 await screenshot(ev,'add-dialog');if(expand)await openSelector(ev);
}
async function enterDraft(ev,name){const c=await draftField();if(!c)throw new SetupError('Unique draft textbox unavailable.');await c.fill(name);if(await c.inputValue()!==name)throw new SetupError('Draft input did not retain exact name.');await screenshot(ev,'name-entered');return name;}
async function alerts(){return page.locator('[role="alert"], .ant-message-notice-content, .ant-notification-notice-message, .ant-notification-notice-description, .ant-form-item-explain-error').allTextContents().then(a=>[...new Set(a.map(clean).filter(Boolean))].slice(0,20)).catch(()=>[]);}
function endpointHint(raw){try{const u=new URL(raw);if(u.protocol!=='https:'||!(u.hostname==='airgo.airsquire.ai'||u.hostname.endsWith('.airsquire.ai'))||/auth|login|token|session/i.test(u.pathname))return null;
 return u.pathname.split('/').filter(Boolean).map(s=>/^(api|v\d+|collections?|comparisons?|capture[s]?|reports?|projects?|items?|graphql|progress|reporting|create|add|list|detail|generate)$/i.test(s)?s:':segment').join('/');}catch{return null;}}
async function duplicateWarning(){
 const m=await openModal();if(!m)return [];
 const a=await visible(m.getByText('The item already exists in the collection.',{exact:true}));
 return a.length?['The item already exists in the collection.']:[];
}
async function observeWrite(ev,label,dispatch){
 const before=await alerts(), beforeFeedback=[...new Set([...before,...await duplicateWarning()])], network=[];let dispatched=false;
 const listener=r=>{try{const method=r.request().method(),type=r.request().resourceType(),route=endpointHint(r.url());if(route&&['xhr','fetch'].includes(type)&&(/^(POST|PUT|PATCH|DELETE)$/.test(method)||/collection|comparison|items|report/.test(route)))network.push({method,route,status:r.status()});}catch{}};
 page.on('response',listener);
 try{dispatched=true;await dispatch();const seen=new Set();for(let i=0;i<12;i++){for(const t of await alerts())if(!before.includes(t))seen.add(t);await delay(250);}lastWrite={label,network,beforeFeedback,feedback:[...seen]};log('Single-dispatch write evidence',lastWrite);await screenshot(ev,label);return lastWrite;}
 catch(e){throw new SetupError('Write '+label+' may have dispatched; do not rerun or retry blindly. Inspect QA fixture and evidence. '+clean(String(e.message).split('\n')[0]));}
 finally{page.off('response',listener);if(dispatched&&network.length)log('Observed response statuses (no bodies or query strings)',network);}
}
async function addName(ev,name,{whitespace=false}={}){
 assertWrite(name,whitespace);const input=await draftField();if(!input||await input.inputValue()!==name)throw new SetupError('Name changed; no create dispatched.');
 const row=input.locator('xpath=ancestor::*[.//button][1]');
 const controls=[row.getByRole('button',{name:/^plus$/i}),row.locator('button').filter({has:page.locator('[data-icon=plus], [aria-label=plus]')}),page.getByRole('button',{name:'plus',exact:true})];
 const c=await firstUnique(controls,1500);if(c&&!await c.isEnabled()){await screenshot(ev,'plus-disabled');return {method:'disabled',enabled:false};}
 if(whitespace||caseID==='PR-041'){
   // Known risky/ambiguous negative tests: retain manual approval and final review.
   await fallback(ev,'plus-negative','Inspect exact draft; click plus ONCE only if enabled. Do not add a comparison.');return {method:'manual-negative'};
 }
 const target=await actionable(controls);if(!target){await fallback(ev,'plus-manual','Click the plus button ONCE for exact QA name '+name+' only. Never retry.');return {method:'manual',network:[],feedback:[]};}
 await screenshot(ev,'plus-before');return observeWrite(ev,'plus-result',()=>target.click({timeout:8000}));
}
async function chooseExactQA(ev,name){
 if(!qaName(name))throw new SetupError('Invalid QA selection target.');
 if(!await selectedName(name)){
   await openSelector(ev);
   const options=[page.getByTitle(name,{exact:true}),page.getByRole('option',{name,exact:true}),page.getByText(name,{exact:true})];
   if(!await clickControl(options,'exact unique QA collection'))await fallback(ev,'select-qa','Select only the exact, newly created QA collection '+name+'. Do not save.');
 }
 try{await checkEventually(()=>selectedName(name),'Exact active collection selection could not be verified.',3500);}catch{await diagnostic(ev,'active-selection-unknown');if(!mayAssist)throw new SetupError('Exact active collection selection could not be verified; no save.');log('Exact selected name requires tester confirmation at the single-save fallback.');}
 await screenshot(ev,'qa-selected');
}
async function previewFingerprint(){
 const deadline=Date.now()+14000;let previous=null;
 do{
   const m=await openModal();if(!m)return null;
   const boxes=await m.evaluate(root=>{
     const r=root.getBoundingClientRect();
     function panel(label){
       const leaves=Array.from(root.querySelectorAll('*')).filter(e=>e.textContent.trim()===label&&!Array.from(e.children).some(c=>c.textContent.trim()===label));
       const panels=[];
       for(const l of leaves){
         const lb=l.getBoundingClientRect();if(!lb.width||!lb.height)continue;
         for(let e=l.parentElement;e&&e!==root;e=e.parentElement){
           const b=e.getBoundingClientRect();
           if(b.width>r.width*.32&&b.width<r.width*.53&&b.height>130&&b.y<r.y+r.height*.48&&b.bottom<r.bottom){
             if(!Array.from(e.querySelectorAll('img')).some(im=>!im.complete||im.naturalWidth===0)&&!e.querySelector('.ant-spin-spinning')){
               const hit=document.elementFromPoint(b.x+b.width*.5,b.y+b.height*.5);
               if(hit&&e.contains(hit))panels.push({x:b.x,y:b.y,width:b.width,height:b.height});
             }break;
           }
         }
       }
       return panels.length===1?panels[0]:null;
     }
     const a=panel('Main View'),b=panel('Compare View');
     return a&&b&&a.x+a.width<=b.x+3?[a,b]:null;
   }).catch(()=>null);
   if(boxes){
     const fps=await Promise.all(boxes.map(async b=>hash(await page.screenshot({clip:{x:Math.ceil(b.x),y:Math.ceil(b.y),width:Math.floor(b.width)-2,height:Math.floor(b.height)-2},animations:'disabled',timeout:5000})))).catch(()=>null);
     if(fps&&eq(fps,previous))return fps;
     previous=fps;
   }else previous=null;
   await delay(400);
 }while(Date.now()<deadline);
 return null;
}
async function saveComparison(ev,name,label){
 assertWrite(name);if(!await selectedName(name)){if(!mayAssist)throw new SetupError('Selected collection is not verified as the unique current fixture.');return observeWrite(ev,label,()=>guardedStep(ev,'save-manual','Confirm the selected collection is exactly '+name+' and click Add to Collection ONCE. Wait for success/rejection, never retry.'));}
 const m=await openModal();if(!m)throw new SetupError('Save modal not confirmed.');
 const c=await actionable([m.getByRole('button',{name:'Add to Collection',exact:true})]);
 if(!c)throw new SetupError('Scoped Add to Collection button is disabled or ambiguous. No save dispatched.');
 await screenshot(ev,label+'-before');const response=await observeWrite(ev,label,()=>c.click({timeout:8000}));
 if(await openModal()&&!response.feedback.length){try{await checkEventually(async()=>!await openModal()||(await alerts()).length>0,'No completion evidence after save dispatch.',10000);}catch{await diagnostic(ev,'save-outcome-uncertain');throw new SetupError('Save dispatched once but result is uncertain. Do not retry; inspect exact QA fixture before further writes.');}}
 return response;
}
async function exitModal(ev){const m=await openModal();if(!m)return;
 if(!await clickControl([m.getByRole('button',{name:'Cancel',exact:true})],'Cancel modal'))await fallback(ev,'cancel-modal','Close dialog without creating/saving anything else.');
 await checkEventually(async()=>!await openModal(),'Dialog still visible after cancellation.',5000);
}
// Collection list: name is a breadcrumb span, not a selected option/heading.
async function collectionLayout(name){
 return page.evaluate(({name,floor})=>{
   const rect=e=>e.getBoundingClientRect();
   const vis=e=>{const b=rect(e),c=getComputedStyle(e);return b.width>0&&b.height>0&&b.right>0&&b.left<innerWidth&&b.bottom>0&&b.top<innerHeight&&c.visibility!=='hidden'&&c.display!=='none';};
   const txt=e=>(e.innerText||e.textContent||'').trim();
   const leaf=(root,text)=>Array.from(root.querySelectorAll('span,div,p,a,button,h1,h2,h3,h4,li')).filter(e=>vis(e)&&txt(e)===text&&!Array.from(e.children).some(c=>txt(c)===text));
   const all=leaf(document,'All Collections').filter(e=>{const b=rect(e);return b.y>=40&&b.y<180&&b.height<70;});
   const named=leaf(document,name).filter(e=>{const b=rect(e);return all.some(a=>Math.abs(rect(a).y+rect(a).height/2-b.y-b.height/2)<22&&b.x>=rect(a).right-2&&b.x<innerWidth*.78);});
   const exportButtons=Array.from(document.querySelectorAll('button,[role=button]')).filter(e=>vis(e)&&/^Export$/i.test(txt(e)));
   const identity=all.length>0&&named.length===1&&exportButtons.length===1&&leaf(document,'Create New Collection').length>0;
   if(!identity)return {identity:false,count:null,items:[],reason:'Exact breadcrumb and collection controls not confirmed'};
   const head=rect(named[0]);const listButton=leaf(document,'Create New Collection')[0];const sidebarRight=rect(listButton).right;
   const mains=leaf(document,'Main View').filter(e=>rect(e).x>sidebarRight&&rect(e).y>head.bottom);
   const compares=leaf(document,'Compare View').filter(e=>rect(e).x>sidebarRight&&rect(e).y>head.bottom);
   const pairs=[];
   for(const main of mains){
     for(let e=main.parentElement;e&&e!==document.body;e=e.parentElement){
       const ml=mains.filter(x=>e.contains(x)),cl=compares.filter(x=>e.contains(x));
       if(ml.length>1||cl.length>1)break;
       if(ml.length!==1||cl.length!==1||!txt(e).includes(floor))continue;
       const mb=rect(main),cb=rect(cl[0]),b=rect(e);
       if(cb.x<=mb.x||Math.abs(mb.y-cb.y)>25||b.x<sidebarRight-5||b.width>innerWidth*.8)continue;
       // Only record loaded image identities; never retain image URLs in logs.
       const imageFor=label=>{
         for(let a=label.parentElement;a&&a!==e;a=a.parentElement){
           const ab=rect(a);
           if(ab.width<70||ab.height<65)continue;
           const ims=[...a.querySelectorAll('img')].filter(i=>i.complete&&i.naturalWidth>0&&rect(i).width>65&&rect(i).height>65);
           if(ims.length===1)return ims[0].currentSrc||ims[0].src;
           if(ims.length>1)break;
           const bg=getComputedStyle(a).backgroundImage;
           if(bg&&bg.startsWith('url('))return bg.slice(4,-1).replace(/^["']|["']$/g,'');
         }return null;
       };
       pairs.push({x:mb.x,y:mb.y,metadata:floor,images:[imageFor(main),imageFor(cl[0])]});break;
     }
   }
   pairs.sort((a,b)=>a.y-b.y||a.x-b.x);
   const explicitEmpty=['No items','No items found','No data','No Data','No data found','This collection is empty','Empty collection'].some(t=>leaf(document,t).some(e=>rect(e).x>sidebarRight&&rect(e).y>head.bottom));
   const empty=explicitEmpty&&!mains.length&&!compares.length;
   const count=empty?0:(pairs.length>0&&pairs.length===mains.length&&pairs.length===compares.length?pairs.length:null);
   return {identity:true,count,empty,items:pairs,reason:count===null?'No complete paired cards or explicit empty state':'Exact breadcrumb and paired comparison cards'};
 },{name,floor:L3}).then(s=>({...s,items:s.items.map(({x,y,metadata,images})=>({x,y,metadata,previewIds:images.filter(Boolean).map(i=>{
   try{const u=new URL(i);return hash(u.protocol==='http:'||u.protocol==='https:'?u.origin+u.pathname:i);}catch{return hash(i);}
 })}))})).catch(()=>({identity:false,count:null,items:[],reason:'Collection layout discovery failed'}));
}
async function openCollectionPanel(ev,name){
 if(!qaName(name)&&!(['PR-057','PR-069','PR-071'].includes(caseID)&&name===REUSE&&/^QA_B4_[0-9]{14}_[a-f0-9]{6}_048$/.test(name)))throw new SetupError('Invalid collection detail target.');
 if(await openModal())await exitModal(ev);
 if(!(await collectionLayout(name)).identity){
   const exact=()=>[page.getByRole('button',{name:'All Collections',exact:true}),page.getByRole('menuitem',{name:'All Collections',exact:true}),page.getByText('All Collections',{exact:true})];
   if(!await firstUnique(exact(),300)){
     await clickControl([btn('Collections'),page.getByRole('button',{name:/^Collections$/i})],'Collections menu',2000);
   }
   if(!await clickControl(exact(),'All Collections',2500)){
     const nav=page.locator('nav,aside,[role=navigation]');
     await clickControl([nav.getByRole('button',{name:'Collections',exact:true}),nav.getByRole('link',{name:'Collections',exact:true}),nav.getByTitle('Collections',{exact:true}),page.getByTitle('Collections',{exact:true}),page.locator('.sidebar-menu-label').filter({hasText:/^Collections$/})],'Collections sidebar',1200);
   }
   await delay(700);
   if(!(await collectionLayout(name)).identity){
     // The same exact text may also be the breadcrumb. Only choose a sidebar row.
     const targets=[page.getByTitle(name,{exact:true}),page.getByRole('button',{name,exact:true}),page.getByText(name,{exact:true})];
     let clicked=false;
     for(const t of targets){
       const left=[];
       for(const c of await visible(t)){const b=await c.boundingBox();if(b&&b.x>=60&&b.x<page.viewportSize().width*.24&&b.y>125&&b.width<page.viewportSize().width*.35)left.push(c);}
       if(left.length===1){const c=left[0];try{await c.click({trial:true,timeout:1000});}catch{continue;}await c.click({timeout:6000});clicked=true;break;}
     }
     try{await checkEventually(async()=>(await collectionLayout(name)).identity,'Exact collection breadcrumb not confirmed.',6000);}
     catch{await fallback(ev,'collection-panel','Open All Collections and select ONLY '+name+'. Wait for its contents; do not edit anything.');}
   }
 }
 if(!(await collectionLayout(name)).identity)throw new SetupError('Exact collection breadcrumb not confirmed; no further changes.');
 await screenshot(ev,'collection-opened');
}
function countFromLabels(labels){const n=[...new Set(labels.map(t=>String(t).match(/^\s*(\d+)\s+(?:items?|comparisons?|results?)\s*$/i)?.[1]).filter(x=>x!==undefined).map(Number))];return n.length===1?n[0]:null;}
async function detailSnapshot(name){return collectionLayout(name);}
async function readCardDates(ev,name,s,label){
 if(!s.identity||!s.count||s.count>2||s.items.length!==s.count)return s;
 const items=[];
 // Open each known comparison preview read-only; Back only, never Save Changes.
 for(let i=0;i<s.count;i++){
   const now=await collectionLayout(name);if(!now.identity||now.count!==s.count)break;
   const card=now.items[i],matches=[];
   for(const l of await visible(page.getByText('Main View',{exact:true}))){
     const b=await l.boundingBox();if(b&&Math.abs(b.x-card.x)<4&&Math.abs(b.y-card.y)<4)matches.push(l);
   }
   if(matches.length!==1)break;
   const target=matches[0];
   try{await target.click({trial:true,timeout:1200});}catch{break;}
   await target.click({timeout:8000});
   const edit=page.getByText(/^Editing Item \d+\s*\/\s*\d+$/);
   const header=await firstUnique([edit],6500);
   if(!header){if((await collectionLayout(name)).identity)break;throw new SetupError('Unexpected page after read-only card opening; inspect and return without saving.');}
   const match=(await header.innerText()).match(/Editing Item (\d+)\s*\/\s*(\d+)/);
   let dates=null;
   try{dates=await checkEventually(async()=>{const vp=page.viewportSize();const d=await inspectDateControls(true,vp);return d.valid?d.controls.map(x=>x.date):null;},'Saved comparison dates not visible.',8000);}catch{}
   await screenshot(ev,label+'-item-'+(i+1));
   const nameHeader=await visible(page.getByText(name,{exact:true}));
   const exactTop=await Promise.all(nameHeader.map(x=>x.boundingBox()));
   const identity=exactTop.some(b=>b&&b.y<60&&b.x>=100);
   const back=await actionable([btn('Back')],2000);
   if(!identity||!back)throw new SetupError('Editor identity or Back control uncertain. Return manually without saving; no further actions.');
   await back.click({timeout:8000});
   await checkEventually(async()=>(await collectionLayout(name)).identity,'Did not return to exact fixture after read-only editor.',8000);
   if(!match||Number(match[1])!==i+1||Number(match[2])!==s.count||!eq(dates,[APR,FEB]))break;
   items.push({...card,metadata:L3+' | 10 Apr 2026 | 27 Feb 2026'});
 }
 return {...s,items:items.length===s.count?items:s.items,editorVerified:items.length===s.count};
}
function completeItems(s){return !!s?.identity&&Number.isInteger(s.count)&&s.items.length===s.count&&s.items.every(x=>x.previewIds.length===2&&/10\s+Apr\s+2026/i.test(x.metadata)&&/27\s+Feb\s+2026/i.test(x.metadata));}
function itemKey(i){return JSON.stringify(i.previewIds);}
function retained(before,after){return completeItems(before)&&completeItems(after)&&before.items.every(x=>after.items.some(y=>itemKey(x)===itemKey(y)&&x.metadata===y.metadata));}
async function readIdentity(ev,name,label,expected=null){
 let s=await detailSnapshot(name);for(let i=0;i<8&&(!s.identity||s.count===null);i++){await delay(450);s=await detailSnapshot(name);}
 await screenshot(ev,label);
 if(s.identity&&Number.isInteger(s.count)){
   if(expected!==null&&s.count!==expected)throw new SetupError('Unexpected fixture count '+s.count+' (required '+expected+'); no further save.');
   if(s.count>0)s=await readCardDates(ev,name,s,label);
 }
 log('Fixture observation '+label,s);
 if(s.identity&&Number.isInteger(s.count)&&completeItems(s))return s;
 await diagnostic(ev,label);
 if(!mayAssist)return {...s,manualRequired:true};
 const count=s.identity&&Number.isInteger(s.count)?String(s.count):await prompt('Visible item count for exact QA collection '+name+' (u if uncertain): ');
 const n=/^\d+$/.test(count)?Number(count):null;
 const metadata=n===0?'Empty collection, zero items':clean(await prompt('Confirm each comparison viewpoint and dates (the card editor screenshots show dates); u if uncertain: '));
 if(n===null||!metadata||metadata==='u'||(expected!==null&&n!==expected))throw new SetupError('QA collection fixture count/metadata not confirmed.');
 return {...s,count:n,manualMetadata:metadata,manualRequired:true};
}
function repeatOutcome(before,after,feedback){
 if(!Number.isInteger(before?.count)||before.count!==1||!Number.isInteger(after?.count))return 'Review';
 if(after.count===0||after.count>2)return after.identity&&before.identity&&Number.isInteger(after.count)&&!after.manualRequired&&!before.manualRequired?'Fail':'Review';
 if(!retained(before,after))return 'Review';
 const duplicate=(feedback||[]).some(t=>/duplicate|already (?:exists|added|in (?:the|this) collection)|same comparison/i.test(t));
 if(after.count===1&&duplicate)return 'Pass';
 // A generic success toast or count increase does not establish the duplicate policy.
 if(after.count===2&&duplicate&&after.items.every(x=>itemKey(x)===itemKey(before.items[0])))return 'Fail';
 return 'Review';
}
async function autoFixture(ev,name,withItem=true){
 await startCompare(ev);await collectionDialog(ev);if((await visible(page.getByTitle(name,{exact:true}))).length||(await visible(page.getByRole('option',{name,exact:true}))).length)throw new SetupError('Current run QA fixture already exists; abort to avoid reusing prior data.');await enterDraft(ev,name);const creation=await addName(ev,name);if(creation.method==='disabled')throw new SetupError('Valid QA name creation disabled.');
 if(!withItem){await exitModal(ev);return {creation};}
 await chooseExactQA(ev,name);lastPreview=await previewFingerprint();if(!lastPreview){await fallback(ev,'preview-verification','Confirm the two previews are the same physical viewpoint on 10 Apr and 27 Feb. Do not click Add to Collection.');}
 const saved=await saveComparison(ev,name,'fixture-save-one');await openCollectionPanel(ev,name);const one=await readIdentity(ev,name,'fixture-one-item',1);
 if(one.count!==1||(!completeItems(one)&&!one.manualMetadata))throw new SetupError('One saved item was not independently verified. No repeat write dispatched.');
 return {creation,saved,one,preview:lastPreview};
}

// Batch 5: bounded repeated confirmation on the exact, tester-owned QA collection.
const REUSE = process.argv.find(x=>x.startsWith('--collection='))?.slice(13) || 'QA_B4_20261226030620_a41239_048';
const REPORT_CONFIRM = 'Generate & Send to Email';
const REPORT_HISTORY = 'View All Reports';
const REPORT_ACK = 'Report Generation Initiated';
const REPORT_ROW_SELECTOR = 'tr,[role="row"],.ant-table-row,.ant-list-item,[role="listitem"]';
const REPORT_REPEAT_WINDOW_MS = 1000;
function countInput(raw){return /^(0|[1-9]\d*)$/.test(raw)?Number(raw):null;}
function repeatDecision({firstClick,repeatState,newCount,conflict,historyVerified,controlled,baselineConsistent=true}){
 if(!firstClick || !historyVerified || !Number.isInteger(newCount) || newCount<0 || !baselineConsistent) return 'Review';
 if(conflict==='yes')return 'Fail';
 if(newCount>1 && controlled==='no')return 'Fail';
 if(!['prevented-disabled','prevented-closed','second-click-dispatched'].includes(repeatState))return 'Review';
 if(newCount===1 && conflict==='no')return 'Pass';
 if(newCount>1 && controlled==='yes' && conflict==='no')return 'Pass';
 return 'Review';
}
async function reportRows(name){
 const rows=await page.evaluate(({sel,name})=>{
  const vis=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return r.width>0&&r.height>0&&c.display!=='none'&&c.visibility!=='hidden'};
  const norm=t=>String(t??'').toLowerCase().replace(/[_\s]+/g,' ').trim();
  const token=norm(name);
  const matches=[...document.querySelectorAll(sel)].filter(e=>vis(e)&&norm(e.innerText).includes(token));
  return matches.filter(e=>!matches.some(a=>a!==e&&e.contains(a))).map(e=>({text:e.innerText.trim().slice(0,1000),downloadReady:[...e.querySelectorAll('a,button,[role="button"]')].some(b=>vis(b)&&/^download$/i.test(b.innerText.trim())&&!b.disabled&&b.getAttribute('aria-disabled')!=='true')}));
 },{sel:REPORT_ROW_SELECTOR,name}).catch(()=>[]);
 return rows.map(x=>({text:clean(x.text),downloadReady:x.downloadReady}));
}
// Inspect the same original DOM node; never resolve a replacement confirmation
// after first dispatch, click a new dialog, force a disabled button or retry.
async function reportButtonState(handle){
 try{
  return await handle.evaluate((e,ack)=>{
   const vis=x=>{const r=x.getBoundingClientRect(),s=getComputedStyle(x);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden';};
   const acknowledged=[...document.querySelectorAll('h1,h2,h3,h4,span,div,p')].some(x=>vis(x)&&x.innerText?.trim()===ack&&!Array.from(x.children).some(c=>c.innerText?.trim()===ack));
   if(!e.isConnected||!vis(e))return {visible:false,acknowledged};
   const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
   const disabled=e.matches(':disabled,[disabled],[aria-disabled="true"],.ant-btn-disabled')||!!e.closest('[aria-disabled="true"],fieldset[disabled]');
   const loading=e.classList.contains('ant-btn-loading')||e.getAttribute('aria-busy')==='true'||!!e.querySelector('.ant-btn-loading-icon,[role="progressbar"]');
   const sameLabel=(e.innerText||e.getAttribute('aria-label')||'').replace(/\s+/g,' ').trim()==='Generate & Send to Email';
   const hit=document.elementFromPoint(x,y);
   return {visible:true,disabled,loading,sameLabel,hit:hit===e||e.contains(hit),acknowledged};
  },REPORT_ACK);
 }catch{return {unknown:true};}
}
async function openReportDialog(ev,name){
 if(!(await collectionLayout(name)).identity)throw new SetupError('Exact collection breadcrumb not confirmed before opening export.');
 const submitLoc=()=>page.getByRole('button',{name:REPORT_CONFIRM,exact:true});
 if(!await firstUnique([submitLoc()],300)){
  if(!await clickControl([page.getByRole('button',{name:/^(?:down\s+)?Export$/i})],'Export menu'))await guardedStep(ev,'export-menu-manual','Open Export for '+name+' only. Do not generate.');
  await screenshot(ev,'export-menu');
  if(!await clickControl([page.getByRole('menuitem',{name:'Generate Report',exact:true}),btn('Generate Report')],'Generate Report dialog'))await guardedStep(ev,'report-dialog-manual','Open Generate Report for '+name+' only. Do not click Generate & Send to Email.');
 }
 const submit=await firstUnique([submitLoc()],8000);
 if(!submit||!await submit.isEnabled())throw new SetupError('One enabled Generate & Send to Email button was not found.');
 await screenshot(ev,'confirmation-before');
 return submit;
}
async function openReportHistory(ev,name){
 if(await firstUnique([btn(REPORT_HISTORY)],3000)){
  if(await clickControl([btn(REPORT_HISTORY)],REPORT_HISTORY,2500))await screenshot(ev,'history-opened');
 }
 await guardedStep(ev,'history-visible','Open View All Reports (if not already open) and identify reports belonging ONLY to '+name+'. Wait until the new job(s) and their statuses are visible. Refresh the history if needed. Do NOT click Generate again.');
}
// Additional Batch 5 tests: no report submissions or collection mutations.
function normalizeReportTitle(t){return String(t??'').replace(/\s+/g,' ').trim().toLowerCase();}
function markerKey(t){return String(t??'').toLowerCase().replace(/[^a-z0-9]/g,'');}
function yesNo(t){return /^y(es)?$/i.test(t)?'yes':/^no?$/i.test(t)?'no':'unknown';}
function cancelVerdict(d){
 if(d.cancelled!==true||!d.beforeVerified||!d.afterVerified)return 'Review';
 if(d.markerAfter>0||d.newMatching==='yes'||d.email==='yes'||d.collectionUnchanged==='no'||d.reopened===false)return 'Fail';
 if(d.markerBefore===0&&d.markerAfter===0&&d.newMatching==='no'&&d.email==='no'&&d.collectionUnchanged==='yes'&&d.reopened===true)return 'Pass';
 return 'Review';
}
function recoveryVerdict(d){
 if(!d.offlineVerified||!d.onlineVerified||!d.firstDispatched)return 'Blocked';
 if(d.brokenPresentedSuccess==='yes'||d.onlinePdf===false||d.content==='no'||d.noNewGeneration==='no')return 'Fail';
 // A valid offline download may use a cache or a browser download path outside
 // page network emulation. Do not falsely claim failed-download recovery.
 if(d.offlinePdf===true)return 'Review';
 if(d.offlinePdf===false||d.offlineOutcome==='failure'||d.offlineOutcome==='no-download'){
  if(d.onlinePdf===true&&d.content==='yes'&&d.noNewGeneration==='yes'&&d.brokenPresentedSuccess==='no')return 'Pass';
 }
 return 'Review';
}
async function reportsReady(){
 if(!trustedAirGoPage(page))return false;
 const names=['Title','Report Family','Type','Status','Generated At','Actions'];
 for(const n of names){
  if(!(await visible(page.getByRole('columnheader',{name:new RegExp('^'+n+'$','i')}))).length&&!(await visible(page.getByText(n,{exact:true}))).length)return false;
 }
 return !!(await visible(page.getByText('All Reports',{exact:true}))).length;
}
async function openAllReports(ev,label){
 if(!await reportsReady()){
  // Only use accessibly labelled existing navigation; no guessed coordinates.
  const loc=[page.getByRole('tab',{name:'All Reports',exact:true}),btn('All Reports'),page.getByRole('link',{name:'All Reports',exact:true}),page.getByTitle('All Reports',{exact:true}),page.getByRole('button',{name:'Reports',exact:true}),page.getByTitle('Reports',{exact:true})];
  if(await clickControl(loc,'All Reports navigation',2500)){
   await delay(400);
   if(!await reportsReady())await clickControl([page.getByRole('tab',{name:'All Reports',exact:true}),page.getByText('All Reports',{exact:true})],'All Reports tab',2000);
  }
  if(!await reportsReady())await guardedStep(ev,label+'-navigation','Open the All Reports tab using the green sidebar reports/team icon. Wait for the report table. Do not generate any report.');
 }
 await checkEventually(reportsReady,'All Reports table headers not confirmed.',8000);
 await screenshot(ev,label);
}
async function historyTitleSnapshot(marker){
 if(!await reportsReady())throw new SetupError('All Reports table not confirmed.');
 const rows=await page.getByRole('row').all();
 let count=0,markerRows=0;
 for(const r of rows){
  if(!await r.isVisible().catch(()=>false))continue;
  const cells=await r.getByRole('cell').all();
  if(cells.length<6)continue;
  count++;
  if(markerKey(await cells[0].innerText())===markerKey(marker))markerRows++;
 }
 return {visibleReportRows:count,markerMatches:markerRows};
}
async function cancelDialogScoped(ev,name){
 const modal=await firstUnique([page.getByRole('dialog').filter({hasText:'Export Collection Report'}),page.locator('.ant-modal-content').filter({hasText:'Export Collection Report'})],3000);
 if(modal){
  const b=await actionable([modal.getByRole('button',{name:'Cancel',exact:true})],1500);
  if(b){await b.click({timeout:3000});}
  else await guardedStep(ev,'cancel-manual','Click ONLY Cancel in Export Collection Report. Do NOT click Generate & Send to Email.');
 }else await guardedStep(ev,'cancel-manual','Click ONLY Cancel in Export Collection Report. Do NOT click Generate & Send to Email.');
 await checkEventually(async()=>!(await visible(btn(REPORT_CONFIRM))).length&& (await collectionLayout(name)).identity,'Dialog did not close or original collection was not restored.',8000);
 await screenshot(ev,'cancelled');
}
async function setCancelMarker(ev,marker){
 const modal=await firstUnique([page.getByRole('dialog').filter({hasText:'Export Collection Report'}),page.locator('.ant-modal-content').filter({hasText:'Export Collection Report'})],3000);
 let field=null;
 if(modal){
  field=await firstUnique([modal.getByLabel('Title',{exact:true}),modal.getByRole('textbox',{name:'Title',exact:true}),modal.locator('input:not([readonly]):not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=search])')],1200);
 }
 // Only fill when the label or exact current default title proves the target.
 if(field){
  const description=await field.evaluate(e=>({value:e.value||'',label:[...e.labels||[]].map(x=>x.innerText).join(' '),id:e.id||'',aria:e.getAttribute('aria-label')||''})).catch(()=>null);
  if(description&&(/title/i.test(description.label+' '+description.id+' '+description.aria)||markerKey(description.value).includes(markerKey(REUSE)))){
   await field.fill(marker);
   if(await field.inputValue()===marker){await screenshot(ev,'cancel-title');return;}
  }
 }
 await guardedStep(ev,'cancel-title-manual','Set ONLY the report Title to '+marker+'. Do not click Generate & Send to Email.');
 const exact=await page.locator('input').evaluateAll((nodes,marker)=>nodes.filter(e=>e.value===marker&&e.getBoundingClientRect().width>0).length,marker);
 if(exact!==1)throw new SetupError('Unique cancel-test title not confirmed.');
}
async function namedReportRows(title){
 const all=await page.getByRole('row').all(), matches=[];
 for(const r of all){
  if(!await r.isVisible().catch(()=>false))continue;
  const cells=await r.getByRole('cell').all();
  if(cells.length<7)continue;
  if(normalizeReportTitle(await cells[0].innerText())!==normalizeReportTitle(title))continue;
  const metadata={title:clean(await cells[0].innerText()),family:clean(await cells[1].innerText()),type:clean(await cells[2].innerText()),status:clean(await cells[3].innerText()),generatedAt:clean(await cells[5].innerText())};
  matches.push({row:r,metadata});
 }
 return matches;
}
async function readyReportTarget(title){
 const matches=await namedReportRows(title);
 if(matches.length!==1)return null;
 const {row,metadata}=matches[0];
 if(!/^collection report$/i.test(metadata.family)||!/^PDF$/i.test(metadata.type)||!/^done$/i.test(metadata.status))return null;
 const loc=await firstUnique([row.getByRole('link',{name:'Download',exact:true}),row.getByRole('button',{name:'Download',exact:true}),row.getByText('Download',{exact:true})],1200);
 if(!loc||!await loc.isEnabled().catch(()=>false))return null;
 return {loc,metadata};
}
const bounded=async(p,ms)=>{let t;try{return await Promise.race([p,new Promise(resolve=>{t=setTimeout(()=>resolve(null),ms)})]);}finally{clearTimeout(t);}};
function pdfFacts(file){
 try{const b=fs.readFileSync(file);return {valid:b.subarray(0,5).toString()==='%PDF-'&&b.subarray(Math.max(0,b.length-4096)).includes(Buffer.from('%%EOF')),bytes:b.length,sha256:hash(b)};}
 catch{return {valid:false,bytes:0};}
}
async function downloadAttempt(ev,loc,label,timeoutMs){
 const captured=[];
 const tracked=new Map();
 const track=p=>{if(tracked.has(p))return;const handler=d=>captured.push(d);tracked.set(p,handler);p.on('download',handler);};
 for(const p of context.pages())track(p);
 context.on('page',track);
 let dispatched=false,attempted=false,outcome='unknown',facts=null,error=null;
 try{
  // No force or retry; exactly one dispatch against the selected row.
  await loc.click({trial:true,timeout:2500});
  attempted=true;
  try{await loc.click({timeout:2500});dispatched=true;}
  catch{outcome='click-uncertain';}
  const end=Date.now()+timeoutMs;
  while(!captured.length&&Date.now()<end)await delay(150);
  if(captured.length===0){if(dispatched)outcome='no-download';}
  else if(captured.length===1){
   const d=captured[0];
   const failure=await bounded(d.failure().then(v=>({value:v})).catch(()=>({value:'download failure unavailable'})),timeoutMs);
   if(failure===null){outcome='download-timeout';await bounded(d.cancel().catch(()=>{}),3000);}
   else if(failure.value){outcome='failure';error=clean(failure.value);}
   else{
    const file=path.join(out,label+'.pdf');
    const saved=await bounded(d.saveAs(file).then(()=>true).catch(()=>false),timeoutMs);
    if(saved===true){facts=pdfFacts(file);outcome=facts.valid?'valid-pdf':'invalid-pdf';}
    else outcome='save-uncertain';
   }
  }else outcome='multiple-downloads';
 }catch(e){error=clean(String(e.message).split('\n')[0]);outcome='actionability-unconfirmed';}
 finally{context.off('page',track);for(const [p,h]of tracked)p.off('download',h);}
 await screenshot(ev,label+'-outcome');
 const result={attempted,dispatched,outcome,file:facts?label+'.pdf':null,pdf:facts,error,eventCount:captured.length};
 log('Download observation: '+label,result);
 return result;
}
async function case069(ev){
 requireInteractive();
 const name=REUSE;
 if(!/^QA_B4_[0-9]{14}_[a-f0-9]{6}_048$/.test(name))throw new SetupError('Exact owned PR-048 fixture required.');
 const marker='PR069 Cancel '+qaRun.replaceAll('_',' ');
 // Read baseline first; unique title makes unsubmitted job identity distinguishable.
 await openAllReports(ev,'history-before');
 const pre=await historyTitleSnapshot(marker);
 const beforeVerified=yesNo(await prompt('Confirm All Reports is loaded, newest first, and no report exists for the unique title "'+marker+'". Note existing reports for your QA collection. [y/n]: '))==='yes';
 if(!beforeVerified||pre.markerMatches!==0)throw new SetupError('Clean report history baseline not confirmed; no cancel attempt performed.');
 await openCollectionPanel(ev,name);
 const before=await checkEventually(async()=>{const s=await collectionLayout(name);return s.identity&&s.count===2?s:null;},'Expected two comparison cards.',8000);
 await screenshot(ev,'collection-before');
 await openReportDialog(ev,name);
 await setCancelMarker(ev,marker);
 await cancelDialogScoped(ev,name);
 const after=await collectionLayout(name);
 await openReportDialog(ev,name); // Reopening proves the dialog can be accessed again.
 await screenshot(ev,'dialog-reopened');
 await cancelDialogScoped(ev,name);
 await openAllReports(ev,'history-after');
 // Reload the verified report-list route to avoid stale history. No report submission.
 await page.reload({waitUntil:'domcontentloaded',timeout:30000});
 await openAllReports(ev,'history-refreshed');
 const post=await historyTitleSnapshot(marker);
 const afterVerified=yesNo(await prompt('Did you check refreshed history for the unique title and other newly created report entries for your exact QA collection? [y/n]: '))==='yes';
 const newMatching=yesNo(await prompt('Did cancelling create ANY new report job for this collection? [yes/no/u]: '));
 const email=yesNo(await prompt('Did cancelling send a new report email (check authorized test inbox if accessible)? [yes/no/u]: '));
 const collectionUnchanged=before.count===2&&after.identity&&after.count===2?yesNo(await prompt('Were both original comparison cards unchanged after cancel? [yes/no/u]: ')):'unknown';
 const d={fixture:name,marker,before,after,pre,post,beforeVerified,afterVerified,markerBefore:pre.markerMatches,markerAfter:post.markerMatches,newMatching,email,collectionUnchanged,cancelled:true,reopened:true};
 await screenshot(ev,'manual-review');
 return verdict(cancelVerdict(d),'Cancelled the unsubmitted export dialog and reopened successfully. Marker matches '+pre.markerMatches+' → '+post.markerMatches+'; new matching jobs: '+newMatching+'; email: '+email+'; original collection unchanged: '+collectionUnchanged+'.',d);
}
async function case071(ev){
 requireInteractive();
 await openAllReports(ev,'ready-report-history');
 let title=process.argv.find(x=>x.startsWith('--report-title='))?.slice(15)||'PR059 Manual Test';
 let target=await readyReportTarget(title);
 if(!target){
  title=await prompt('Enter the exact title of ONE uniquely identifiable DONE PDF report from your own two-item QA collection (as shown in Title column; no generating): ');
  target=await readyReportTarget(title);
 }
 if(!title||!target)throw new SetupError('A unique completed PDF report and Download action could not be identified. No click performed.');
 if(yesNo(await prompt('Confirm "'+target.metadata.title+'" is your own completed QA report with the two correct comparison items [yes/no]: '))!=='yes')throw new SetupError('Owned report identity not confirmed.');
 await screenshot(ev,'download-before');
 const initialMeta=target.metadata;
 let offlineVerified=false,onlineVerified=false,offline={outcome:'not-run',dispatched:false},online={outcome:'not-run',dispatched:false};
 try{
  await context.setOffline(true);
  offlineVerified=await page.evaluate(()=>navigator.onLine===false).catch(()=>false);
  log('Browser-context offline verification',{offlineVerified});
  if(!offlineVerified)throw new SetupError('Browser context did not report navigator.onLine=false.');
  // The test never toggles Windows Wi-Fi or system network.
  offline=await downloadAttempt(ev,target.loc,'offline-attempt',6000);
 }finally{
  await context.setOffline(false);
  onlineVerified=await page.evaluate(()=>navigator.onLine===true).catch(()=>false);
  log('Browser-context online restored',{onlineVerified});
 }
 await screenshot(ev,'network-restored');
 if(!onlineVerified)throw new SetupError('Online mode not verified; no online retry.');
 // Recover report history if the first attempt navigated away.
 if(!await reportsReady())await openAllReports(ev,'history-restored');
 target=await readyReportTarget(title);
 if(!target||normalizeReportTitle(target.metadata.title)!==normalizeReportTitle(initialMeta.title))throw new SetupError('Same unique completed report cannot be identified for retry.');
 online=await downloadAttempt(ev,target.loc,'online-retry',20000);
 let onlinePdf=online.pdf?.valid??null,content='unknown';
 if(onlinePdf===true){
  console.log('\nOpen the downloaded file: '+path.join(out,online.file));
  content=yesNo(await prompt('Does the PDF open normally and contain the expected report title, both original comparison items and correct dates? [yes/no/u]: '));
 }else if(online.outcome==='invalid-pdf')onlinePdf=false;
 const brokenPresentedSuccess=yesNo(await prompt('During the offline attempt, did the UI/browser falsely present an incomplete or corrupt download as successful? [yes/no/u]: '));
 const noNewGeneration=yesNo(await prompt('Confirm the online retry downloaded the same completed report without generating a new report job [yes/no/u]: '));
 const notes=clean(await prompt('Optional observations (including browser download error/message or cached offline result): '));
 await screenshot(ev,'final-review');
 const d={title:clean(title),initialMeta,offline,online,offlineVerified,onlineVerified,firstDispatched:offline.dispatched,offlinePdf:offline.pdf?.valid??null,offlineOutcome:offline.outcome,onlinePdf,content,brokenPresentedSuccess,noNewGeneration,notes};
 const status=recoveryVerdict(d);
 return verdict(status,'Offline attempt: '+offline.outcome+'; online retry: '+online.outcome+'; valid original report confirmed: '+content+'; erroneous offline success: '+brokenPresentedSuccess+'; no new generation: '+noNewGeneration+'. '+notes,d);
}

const tests={
 'PR-069':case069,
 'PR-071':case071,
 'PR-057':async ev=>{
  requireInteractive();
  if(!/^QA_B4_[0-9]{14}_[a-f0-9]{6}_048$/.test(REUSE))throw new SetupError('Reuse must be an exact PR-048 QA fixture (QA_B4_<timestamp>_<token>_048).');
  const name=REUSE;
  console.log('\nPR-057 reuses your existing two-item PR-048 fixture: '+name+'. No new collection, edits or deletions are performed.');
  await openCollectionPanel(ev,name);
  const baselineCollection=await checkEventually(async()=>{const s=await collectionLayout(name);return s.identity&&s.count===2?s:null;},'Expected exactly two paired comparison cards in the exact collection.',10000);
  await screenshot(ev,'two-item-collection');
  if(!/^y(es)?$/i.test(await prompt('Confirm this is YOUR QA collection, with the two distinct correct comparisons (outdoor and corridor), and no one else is generating reports for it [y/n]: ')))throw new SetupError('Tester did not confirm the owned fixture.');
  // Read-only baseline history; the tester may have to open it using the existing
  // Reports UI. Never generate a report to establish a baseline.
  console.log('\nCheck View All Reports BEFORE submission, if accessible. Count existing entries for this exact collection (not all report rows). No report generation yet.');
  const preCount=countInput(await prompt('Existing matching report count (0, 1, ...; u if history is unavailable): '));
  await screenshot(ev,'history-before');
  const preRows=await reportRows(name);
  log('Pre-submission reported count and matched rows',{count:preCount,rows:preRows});
  if(preCount===null){
   if(!/^y(es)?$/i.test(await prompt('Confirm this exact PR-048 fixture has never had a report submitted, based on your own test execution, and that new jobs can be identified by submission time [y/n]: ')))throw new SetupError('No reliable baseline or new-job identity. No report submitted.');
  }
  if(!(await collectionLayout(name)).identity)await openCollectionPanel(ev,name);
  const verified=await collectionLayout(name);
  if(!verified.identity||verified.count!==2)throw new SetupError('Exact two-item collection is not confirmed after history inspection.');
  const submit=await openReportDialog(ev,name);
  const consent=await prompt('This test may generate up to TWO reports and two emails to the configured authorized test account. Verify the dialog refers to '+name+' and has the authorized recipient. Type GENERATE to permit the first click plus at most one immediate repeat if the SAME control remains enabled. Anything else cancels: ');
  if(consent!=='GENERATE')return verdict('Blocked','Tester did not authorize report submission; no report generated.',{fixture:name});
  if(!trustedAirGoPage(page))throw new SetupError('Unexpected origin; no report submitted.');
  // Re-check exact visible button after consent, then keep the element handle.
  const current=await firstUnique([page.getByRole('button',{name:REPORT_CONFIRM,exact:true})],1500);
  if(!current||!await current.isEnabled())throw new SetupError('Confirmation button no longer uniquely actionable.');
  const handle=await current.elementHandle();
  if(!handle)throw new SetupError('Confirmation button detached before submission.');
  const before=await reportButtonState(handle);
  if(before.unknown||!before.visible||before.disabled||before.loading||!before.sameLabel||!before.hit||before.acknowledged)throw new SetupError('Confirmation state changed; no report submitted.');
  await screenshot(ev,'authorized-confirmation-before');
  await handle.click({trial:true,timeout:1500}); // no write
  const lastPreflight=await reportButtonState(handle);
  if(lastPreflight.unknown||!lastPreflight.visible||lastPreflight.disabled||lastPreflight.loading||!lastPreflight.sameLabel||!lastPreflight.hit||lastPreflight.acknowledged||!trustedAirGoPage(page))
   throw new SetupError('Confirmation state changed at final preflight; no report submitted.');
  const reportStartUtc=new Date().toISOString();
  let firstClick=false, repeatState='unknown', immediate={};
  let clickAttempted=false;
  try{
   clickAttempted=true;
   await handle.click({timeout:4000});
   firstClick=true;
   const finished=Date.now();
   immediate=await reportButtonState(handle);
   if(immediate.unknown){
     const ack=await page.getByText(REPORT_ACK,{exact:true}).isVisible().catch(()=>false);
     repeatState=ack?'prevented-closed':'uncertain-after-first';
   }else if(immediate.acknowledged){repeatState='prevented-closed';}
   else if(!immediate.visible){
    const replacements=await visible(page.getByRole('button',{name:REPORT_CONFIRM,exact:true}));
    repeatState=replacements.length===0?'prevented-closed':'uncertain-control-replaced';
   }
   else if(immediate.disabled || immediate.loading){repeatState='prevented-disabled';}
   else if(immediate.sameLabel && immediate.hit && Date.now()-finished<REPORT_REPEAT_WINDOW_MS && trustedAirGoPage(page)){
    // One immediately bounded, real Playwright click on the original handle.
    // A timeout can mean the click dispatched: never retry.
    try{await handle.click({timeout:350});repeatState='second-click-dispatched';}
    catch{repeatState='second-attempt-uncertain';}
   }else{repeatState='uncertain-after-first';}
  }catch{repeatState='first-click-uncertain';}
  const repeatObservedUtc=new Date().toISOString();
  log('Repeated confirmation observation',{reportStartUtc,repeatObservedUtc,firstClick,clickAttempted,repeatState,immediate});
  await screenshot(ev,'immediate-repeat-outcome');
  // Only read the result. No report submission retries.
  try{await page.getByText(REPORT_ACK,{exact:true}).waitFor({state:'visible',timeout:10000});await screenshot(ev,'generation-initiated');}catch{await screenshot(ev,'generation-feedback');}
  await openReportHistory(ev,name);
  const finalRows=await reportRows(name);
  log('Matching report history candidates',finalRows);
  const postCount=countInput(await prompt('Total matching report entries now in View All Reports (u if uncertain): '));
  const newCount=countInput(await prompt('New matching report jobs from THIS submission window only, not earlier runs (u if uncertain): '));
  const baselineConsistent=preCount===null||postCount===null||newCount===null||postCount-preCount===newCount;
  const historyVerified=/^y(es)?$/i.test(await prompt('Did you verify the exact QA collection/report identity, creation time and job statuses, after history settled or was refreshed? [y/n]: '));
  const conflictAnswer=(await prompt('Any conflicting completion states, unexpected failure or unintended duplicate? [yes/no/u]: ')).toLowerCase();
  const conflict=/^y(es)?$/.test(conflictAnswer)?'yes':/^no?$/.test(conflictAnswer)?'no':'unknown';
  let controlled='unknown';
  if(newCount>1){
   const x=(await prompt('Are multiple jobs explicitly intended, separately identifiable and consistent with documented product behavior? [yes/no/u]: ')).toLowerCase();
   controlled=/^y(es)?$/.test(x)?'yes':/^no?$/.test(x)?'no':'unknown';
  }
  const notes=clean(await prompt('Record statuses, timing, visible feedback and repeat behavior (no secrets): '));
  await screenshot(ev,'final-report-history');
  const detail={fixture:name,baselineCollection,preCount,preRows,postCount,newCount,baselineConsistent,historyVerified,firstClick,clickAttempted,repeatState,immediate,reportStartUtc,repeatObservedUtc,finalRows,conflict,controlled,notes,verification:'automated bounded clicks with tester-assisted exact report history reconciliation'};
  const status=repeatDecision(detail);
  return verdict(status,'Initial Generate click: '+(firstClick?'dispatched':'uncertain')+'; repeat: '+repeatState+'; new matching jobs: '+(newCount??'unknown')+'; history verified: '+historyVerified+'; conflicts: '+conflict+'. '+notes,detail);
 }
};

async function resetForNext(ev,force=false,evidenceLabel='baseline-restored'){
 if(!force){
   if(!await isDashboard())await returnViaBack(ev);
 }else{
   if(!homeURL||!trustedAirGoPage(page))throw new SetupError('No trusted dashboard recovery route.');
   await page.goto(homeURL,{waitUntil:'domcontentloaded',timeout:45000});
   await checkEventually(isDashboard,'Recorded dashboard URL did not recover Progress Overview.',45000);
 }
 await waitDashboardReady();const d=await baseline();
 if(!eq(d.range,BASE))throw new SetupError('Independent next-case baseline not restored.');
 await screenshot(ev,evidenceLabel);
}

// Password input is masked in the local terminal; it is never written to logs, files or screenshots.
async function askLocalCredentials(){
 let email=process.env.AIRGO_EMAIL||'', password=process.env.AIRGO_PASSWORD||'';
 if(email&&password)return {email,password};
 if(!process.stdin.isTTY)throw new SetupError('Interactive credentials require a terminal or AIRGO_EMAIL/AIRGO_PASSWORD environment variables.');
 let reader=readline.createInterface({input:process.stdin,output:process.stdout,historySize:0});
 try{if(!email)email=(await reader.question('AirGo email (local input only): ')).trim();}
 finally{reader.close();}
 if(!password){
   let muted=false;
   const output=new Writable({write(chunk,encoding,done){if(!muted)process.stdout.write(chunk,encoding);done();}});
   reader=readline.createInterface({input:process.stdin,output,terminal:true,historySize:0});
   process.stdout.write('AirGo password (hidden): ');muted=true;
   try{password=await reader.question('');}finally{reader.close();output.end();process.stdout.write('\n');}
 }
 if(!email||!password)throw new SetupError('Email and password are required for automatic sign-in.');
 return {email,password};
}
async function prompt(question){
 const reader=readline.createInterface({input:process.stdin,output:process.stdout,historySize:0});
 try{return (await reader.question(question)).trim();}finally{reader.close();}
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function trustedAirGoPage(p){
 try{const u=new URL(p.url());return u.protocol==='https:'&&u.hostname==='airgo.airsquire.ai';}
 catch{return false;}
}
// Authentication diagnostics intentionally exclude full URLs, form text, input values,
// raw network/errors, cookies, screenshots, and storage state.
function authLocation(raw){
 try{
   const u=new URL(raw);
   if(u.protocol==='https:'&&['airgo.airsquire.ai','auth.airsquire.ai'].includes(u.hostname))return u.hostname;
   if(u.protocol==='https:')return 'other HTTPS host';
   if(u.protocol==='about:')return 'blank/loading';
   return 'other non-HTTPS location';
 }catch{return 'unknown location';}
}
function retryEmailAllowed(state){
 return state.sameEmailPage&&state.liveOtherPages===0&&state.otherFrames===0&&
   state.passwordFields===0&&state.emailFieldCount===1&&state.emailButtonCount===1;
}
async function scanPasswordForms(){
 const candidates=[],observed=[];
 const pages=context.pages().filter(p=>!p.isClosed());
 for(const p of pages){
   for(const frame of p.frames()){
     const before=frame.url();
     const entry={window:p===page?'original':'popup/tab',frame:frame===p.mainFrame()?'main':'child',location:authLocation(before),passwordFields:0,signInButtons:0};
     try{
       // A password input may not have the implicit textbox role; prioritize the native type.
       let pw=await visible(frame.locator('input[type="password"]'));
       if(!pw.length){
         pw=await visible(frame.getByLabel('Password',{exact:true}));
         if(!pw.length)pw=await visible(frame.getByPlaceholder('Password',{exact:true}));
         if(!pw.length)pw=await visible(frame.getByRole('textbox',{name:'Password',exact:true}));
       }
       entry.passwordFields=pw.length;
       entry.signInButtons=(await visible(frame.getByRole('button',{name:/^(log\s*in|sign\s*in)$/i}))).length;
       if(pw.length===1&&await pw[0].isEditable({timeout:1000})){
         // Prefer the password's containing form. A fallback to the frame requires
         // a unique login-labelled button; never assume a generic Continue is safe.
         const enclosing=pw[0].locator('xpath=ancestor::form[1]');
         let submit=await visible(enclosing.getByRole('button',{name:/^(log\s*in|sign\s*in)$/i}));
         if(!submit.length)submit=await visible(frame.getByRole('button',{name:/^(log\s*in|sign\s*in)$/i}));
         // A login button may be disabled until the password is filled.
         if(submit.length===1&&frame.url()===before){
           entry.signInEnabled=await submit[0].isEnabled({timeout:1000});
           // Only HTTPS locations can be eligible; unexpected hosts still need confirmation.
           if(new URL(before).protocol==='https:')candidates.push({p,frame,pw:pw[0],submit:submit[0],origin:new URL(before).origin});
         }
       }
     }catch{entry.scanInterrupted=true;}
     observed.push(entry);
   }
 }
 return {candidates,observed,liveOtherPages:pages.filter(p=>p!==page).length};
}
async function findPasswordForm(timeout,watch){
 const deadline=Date.now()+timeout;
 let last='',lastScan;
 while(Date.now()<deadline){
   const scan=await scanPasswordForms();lastScan=scan;
   const safe={openedTabs:watch.opened,closedTabs:watch.closed,liveOtherPages:scan.liveOtherPages,frames:scan.observed,eligibleForms:scan.candidates.length};
   const fingerprint=JSON.stringify(safe);
   if(fingerprint!==last){log('Authentication window scan.',safe);last=fingerprint;}
   if(scan.candidates.length===1)return {form:scan.candidates[0],scan};
   await delay(300);
 }
 return {form:null,scan:lastScan};
}
async function emailStep(credentials){
 if(!trustedAirGoPage(page))throw new SetupError('The email form is not on the expected AirGo HTTPS host.');
 await page.bringToFront();
 await page.getByRole('button',{name:/Login\/Signup with Email/i}).waitFor({state:'visible',timeout:10000});
 const fields=await visible(page.getByRole('textbox',{name:'Email address',exact:true}));
 const buttons=await visible(page.getByRole('button',{name:/Login\/Signup with Email/i}));
 if(fields.length!==1||buttons.length!==1)throw new SetupError('The email sign-in screen is not uniquely identifiable.');
 await fields[0].fill(credentials.email);
 // Listen for new windows before clicking; polling covers delayed frames, in-place
 // redirects, and popups even when one opens or closes before the click returns.
 await buttons[0].click({timeout:10000,noWaitAfter:true});
}
async function locatePasswordWithRecovery(credentials,originalURL){
 const watch={opened:0,closed:0};
 const tracked=new Map();
 const track=p=>{
   watch.opened++;log('New authentication tab/window observed.');
   const onClose=()=>{watch.closed++;log('Authentication tab/window closed.');};
   tracked.set(p,onClose);p.once('close',onClose);
 };
 context.on('page',track);
 try{
   await emailStep(credentials);
   log('Email login button clicked; observing popup, original tab and frames.');
   let found=await findPasswordForm(45000,watch);
   if(found.form)return found.form;
   // Retry the pre-password email step only if the original email screen is intact
   // and there is no other page, child auth frame, password field, or ambiguity.
   const scan=await scanPasswordForms();
   if(scan.candidates.length===1)return scan.candidates[0];
   const sameEmailPage=!page.isClosed()&&trustedAirGoPage(page)&&page.url()===originalURL;
   const fields=sameEmailPage?await visible(page.getByRole('textbox',{name:'Email address',exact:true})):[];
   const buttons=sameEmailPage?await visible(page.getByRole('button',{name:/Login\/Signup with Email/i})):[];
   const state={sameEmailPage,liveOtherPages:scan.liveOtherPages,
     otherFrames:scan.observed.filter(x=>x.frame==='child'&&x.location!=='airgo.airsquire.ai').length,
     passwordFields:scan.observed.reduce((sum,x)=>sum+x.passwordFields,0),
     emailFieldCount:fields.length,emailButtonCount:buttons.length};
   // An interrupted frame scan is an uncertain state, not permission to retry.
   if(retryEmailAllowed(state)&&!scan.observed.some(x=>x.scanInterrupted)&&
      await fields[0].isEditable({timeout:1000})&&await buttons[0].isEnabled({timeout:1000})){
     // Recheck for late popup/navigation just before clicking.
     if(context.pages().filter(p=>!p.isClosed()&&p!==page).length===0&&page.url()===originalURL){
       log('No active authentication window or password form; retrying the email-login step once.',state);
       await emailStep(credentials);
     }
   }else log('Email-login retry skipped to avoid duplicate sign-in windows or actions.',state);
   found=await findPasswordForm(60000,watch);
   if(found.form)return found.form;
   throw new SetupError('No unique HTTPS password form and visible Log In/Sign In control appeared during the extended 105-second lookup. Check the authentication window scan events for popup/redirect/control state. No password was submitted.');
 }finally{
   context.off('page',track);
   for(const [p,handler] of tracked)p.off('close',handler);
 }
}
async function findProjectList(timeout){
 const deadline=Date.now()+timeout;
 while(Date.now()<deadline){
   for(const p of context.pages()){
     if(p.isClosed()||!trustedAirGoPage(p))continue;
     try{
       const filters=await visible(p.getByPlaceholder('Filter by project name...'));
       if(filters.length===1)return {p,filter:filters[0]};
     }catch{/* Wait for navigation to finish. */}
   }
   await delay(250);
 }
 return null;
}
async function autoLogin(){
 let credentials;
 let stage='local credential prompt';
 try{
  credentials=await askLocalCredentials();
  stage='email sign-in screen';
  const field=page.getByRole('textbox',{name:'Email address',exact:true});
  await field.waitFor({state:'visible',timeout:20000});
  if(!trustedAirGoPage(page))throw new SetupError('The email form is not on the expected AirGo HTTPS host.');
  const originalURL=page.url();
  stage='locate password form';
  const form=await locatePasswordWithRecovery(credentials,originalURL);
  const origin=new URL(form.frame.url());
  if(origin.protocol!=='https:'||origin.origin!==form.origin)throw new SetupError('Sign-in form changed origin or is not HTTPS.');
  log('Password form located.',{host:origin.hostname,window:form.p===page?'original tab':'separate tab or popup'});
  if(!(origin.hostname==='airsquire.ai'||origin.hostname.endsWith('.airsquire.ai'))){
    const answer=await prompt('Sign-in form is hosted by '+origin.hostname+'. Verify this is the expected identity provider in Chrome. Continue? [y/N] ');
    if(!/^y(?:es)?$/i.test(answer))throw new SetupError('Unconfirmed identity-provider host.');
  }
  // Do not type after a navigation to a different origin.
  if(new URL(form.frame.url()).origin!==origin.origin)throw new SetupError('Password form changed origin before entry.');
  stage='fill password';
  await form.pw.fill(credentials.password,{timeout:10000});
  credentials.password='';credentials.email='';
  stage='submit credentials';
  if(new URL(form.frame.url()).origin!==origin.origin)throw new SetupError('Sign-in form changed origin before submission.');
  await form.submit.click({timeout:10000});
  log('Log In submitted once; waiting for authenticated project access.');
  stage='authorized project list';
  let list=await findProjectList(20000);
  if(!list){
    // The user's recording navigated the original tab to this exact route after login.
    // Only try that known route once, on the original AirGo page (not the identity-provider form).
    if(!page.isClosed()&&trustedAirGoPage(page)&&(form.p!==page||form.frame!==page.mainFrame()||
      !(await visible(page.getByRole('button',{name:'Log In',exact:true}))).length)){
      log('Checking the recorded project list route once.');
      await page.goto('https://airgo.airsquire.ai/main/projectList',{waitUntil:'domcontentloaded',timeout:20000});
      list=await findProjectList(15000);
    }
  }
  if(!list)throw new SetupError('Authenticated project list did not appear. Sign-in may require a manual step or credentials may not have been accepted.');
  page=list.p;
  log('Sign-in confirmed by visible project list.');
  stage='open assignment project';
  await list.filter.fill('AirGo 360 Live Demo');
  const project=page.locator('td').filter({hasText:'AirGo 360 Live Demo'});
  await project.first().waitFor({state:'visible',timeout:15000});
  await (await one(project,'Assignment project row')).click();
  await waitDashboard();
  log('Assignment project dashboard opened.');
  authentication={status:'Pass',observation:'Authenticated project list and AirGo 360 Live Demo Progress Overview verified.'};
 }catch(e){
   // Raw Playwright errors from fill can expose credentials. Record controlled messages only.
   const reason='Automatic setup stopped at '+stage+'.'+(e instanceof SetupError?' '+e.message:'');
   authentication={status:'Blocked',stage,observation:reason};
   throw new SetupError(reason+' No credentials were captured in runner evidence.');
 }finally{if(credentials){credentials.password='';credentials.email='';}}
}
async function manualSetup(){
 console.log('\nManual fallback: In Chrome, complete sign-in, open AirGo 360 Live Demo > Dashboard > Progress Overview, apply 10 Mar 2021 – 10 Apr 2026, then close the date picker.');
 await prompt('Press Enter HERE once the dashboard is ready: ');
 const candidates=[];
 for(const p of context.pages()){
   if(p.isClosed()||!p.url().startsWith('https://airgo.airsquire.ai/'))continue;
   if(await p.getByText('Progress Overview',{exact:false}).first().isVisible().catch(()=>false))candidates.push(p);
 }
 if(candidates.length!==1)throw new SetupError('Exactly one signed-in project dashboard must be visible. Found '+candidates.length+'.');
 page=candidates[0];await waitDashboard();
 const initial=await dashboard();
 if(!eq(initial.range,BASE))throw new SetupError('Baseline does not match: '+initial.label+'. Re-run with required range.');
 return initial;
}


async function run(){
 try{
  let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=require('@playwright/test'));}
  console.log('\nAirGo QA Batch 5 ('+RUNNER_VERSION+') — '+(loginOnly?'login-only verification':baselineOnly?'baseline-only verification':selected.length+' checks')+'. Evidence: '+out);
  try{browser=await chromium.launch({channel:'chrome',headless:false});}catch{log('Installed Chrome unavailable; trying Playwright Chromium.');browser=await chromium.launch({headless:false});}
  context=await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true});
  context.setDefaultTimeout(8000);
  page=await context.newPage();await page.goto(AIRGO_URL,{waitUntil:'domcontentloaded',timeout:45000});
  if(loginOnly){await autoLogin();return;}
  let initial;
  if(process.argv.includes('--manual-login'))initial=await manualSetup();
  else{
   try{
    await autoLogin();setup.status='In Progress';await waitDashboardReady();
    setup.evidence.push(await shot('authenticated-dashboard'));
    initial=process.argv.includes('--manual-baseline')?await manualSetup():await baseline();
   }catch(e){
    if(process.argv.includes('--no-manual-fallback'))throw e;
    log('Automatic setup requires manual fallback: '+(e instanceof SetupError?clean(e.message):'Unexpected setup error.'));
    initial=await manualSetup();
   }
  }
  // baseline() waits through the asynchronous dashboard filter update.
  // Manual setup returns a snapshot only, so run the same confirmation when manual setup was used.
  if(process.argv.includes('--manual-login')||process.argv.includes('--manual-baseline')||!baselineReadiness(initial).ready)initial=await confirmBaseline();
  if(!trustedAirGoPage(page))throw new SetupError('Baseline verification: unexpected origin.');
  if(!baselineReadiness(initial).ready)throw new SetupError('Baseline verification returned inconsistent readiness: '+JSON.stringify(baselineReadiness(initial)));
  homeURL=page.url();setup.status='Pass';setup.observation='Verified Progress Overview, baseline date range and expected Level 3 capture.';
  setup.evidence.push(await shot('baseline-confirmed'));log('Baseline confirmed',{range:initial.range,count:initial.captureCount,latest:initial.latestCapture});
  if(baselineOnly)return;
  // V2 is hands-off unless --manual-review is provided for targeted fallback.
  console.log('Reusing the exact owned PR-048 fixture: '+REUSE+' (no collection writes).');
  if(process.argv.includes('--trace')){await context.tracing.start({screenshots:true,snapshots:true,sources:false});trace=true;}
  let stop=null;
  for(const id of selected){
   caseID=id;shotSeq=0;floorEntries=0;const evidence=[];let result;
   log('Starting '+DESC[id]);
   try{
    await baseline();await screenshot(evidence,'before');
    result=await tests[id](evidence);
   }catch(e){
    stop=e instanceof SetupError?clean(e.message):'Unexpected browser/locator error: '+clean(String(e.message).split('\n')[0]);
    result=verdict('Blocked','Automation/precondition could not be confirmed: '+stop);
    await screenshot(evidence,'blocked');
    log('Stopped the scenario without further UI actions.');
   }
   if(!stop){
    try{await resetForNext(evidence,!await isDashboard());}
    catch(e){stop='Independent baseline restoration failed: '+clean(String(e.message).split('\n')[0]);await screenshot(evidence,'restore-blocked');}
   }
   if((result.status==='Pass'||result.status==='Fail')&&!evidence.length)result=verdict('Review','Expected evidence not captured; check observation before assigning a final status.',{original:result});
   const row={id,description:DESC[id],...result,time:new Date().toISOString(),evidence:evidence.filter(Boolean)};
   results.push(row);log(row.status+': '+row.observation);save();
   if(stop){
    if(process.argv.includes('--continue-on-blocked')&&id!==selected.at(-1)){
     log('One fresh navigation to previously confirmed dashboard for the next independent case.');
     try{
      const recovery=[];await resetForNext(recovery,true);
      row.recovery={status:'Pass',evidence:recovery,observation:'Verified independent dashboard baseline; prior action not retried.'};
      stop=null;save();continue;
     }catch(e){stop='Recovery failed: '+clean(String(e.message).split('\n')[0]);row.recovery={status:'Blocked',observation:stop};save();}
    }
    log('Batch halted. Remaining selected cases were not run.');break;
   }
  }
  if(stop)for(const id of selected.filter(x=>!results.some(r=>r.id===x)))results.push({id,description:DESC[id],status:'Not Run',observation:'Runner stopped before this case: '+stop,detail:{},evidence:[],time:new Date().toISOString()});
 }catch(e){
  const reason=e instanceof SetupError?clean(e.message):'Runner/setup error: '+clean(String(e.message).split('\n')[0]);
  log(reason);process.exitCode=1;
  if(loginOnly&&authentication.status==='Not Run')authentication={status:'Blocked',observation:reason};
  if(!loginOnly&&setup.status!=='Pass'){setup.status='Blocked';setup.observation=reason;if(authentication.status==='Pass'&&page&&!page.isClosed())setup.evidence.push(await shot('setup-blocked'));}
  for(const id of selected.filter(x=>!results.some(r=>r.id===x)))results.push({id,description:DESC[id],status:'Not Run',observation:reason,detail:{},evidence:[],time:new Date().toISOString()});
 }finally{
  if(trace)await context.tracing.stop({path:path.join(out,'trace.zip')}).catch(()=>log('Trace export failed.'));
  setup.evidence=setup.evidence.filter(Boolean);save();await browser?.close().catch(()=>{});
  const counts=Object.fromEntries(['Pass','Fail','Review','Blocked','Not Run'].map(s=>[s,results.filter(r=>r.status===s).length]));
  if(loginOnly)console.log('Login-only result: '+authentication.status);
  else if(baselineOnly)console.log('Baseline-only result: '+setup.status);
  else console.log('\nBatch 5 results: '+JSON.stringify(counts));
  console.log('Evidence folder: '+out+'\nShare execution-results.json, execution-results.csv and relevant screenshots after reviewing for sensitive data. Keep authenticated trace private.');
 }
}
if(process.argv.includes('--self-test')){
 selfTest();
 const base={firstClick:true,repeatState:'second-click-dispatched',newCount:1,conflict:'no',historyVerified:true,controlled:'unknown',baselineConsistent:true};
 assert.equal(repeatDecision(base),'Pass');
 assert.equal(repeatDecision({...base,repeatState:'prevented-disabled'}),'Pass');
 assert.equal(repeatDecision({...base,repeatState:'prevented-closed'}),'Pass');
 assert.equal(repeatDecision({...base,repeatState:'second-attempt-uncertain'}),'Review');
 assert.equal(repeatDecision({...base,repeatState:'uncertain-control-replaced'}),'Review');
 assert.equal(repeatDecision({...base,firstClick:false}),'Review');
 assert.equal(repeatDecision({...base,historyVerified:false}),'Review');
 assert.equal(repeatDecision({...base,newCount:2,conflict:'yes'}),'Fail');
 assert.equal(repeatDecision({...base,newCount:2,controlled:'no'}),'Fail');
 assert.equal(repeatDecision({...base,newCount:2,controlled:'yes'}),'Pass');
 assert.equal(repeatDecision({...base,newCount:2,controlled:'unknown'}),'Review');
 assert.equal(repeatDecision({...base,newCount:0}),'Review');
 assert.equal(repeatDecision({...base,baselineConsistent:false}),'Review');
 assert.equal(countInput('0'),0);assert.equal(countInput('2'),2);assert.equal(countInput('u'),null);
 const cancelBase={cancelled:true,beforeVerified:true,afterVerified:true,markerBefore:0,markerAfter:0,newMatching:'no',email:'no',collectionUnchanged:'yes',reopened:true};
 assert.equal(cancelVerdict(cancelBase),'Pass');
 assert.equal(cancelVerdict({...cancelBase,markerAfter:1}),'Fail');
 assert.equal(cancelVerdict({...cancelBase,email:'yes'}),'Fail');
 assert.equal(cancelVerdict({...cancelBase,email:'unknown'}),'Review');
 assert.equal(cancelVerdict({...cancelBase,afterVerified:false}),'Review');
 const recoverBase={offlineVerified:true,onlineVerified:true,firstDispatched:true,offlinePdf:null,offlineOutcome:'failure',onlinePdf:true,content:'yes',brokenPresentedSuccess:'no',noNewGeneration:'yes'};
 assert.equal(recoveryVerdict(recoverBase),'Pass');
 assert.equal(recoveryVerdict({...recoverBase,offlineOutcome:'no-download'}),'Pass');
 assert.equal(recoveryVerdict({...recoverBase,offlinePdf:true}),'Review');
 assert.equal(recoveryVerdict({...recoverBase,onlinePdf:false}),'Fail');
 assert.equal(recoveryVerdict({...recoverBase,onlinePdf:null}),'Review');
 assert.equal(recoveryVerdict({...recoverBase,offlineVerified:false}),'Blocked');
 assert.equal(recoveryVerdict({...recoverBase,brokenPresentedSuccess:'yes'}),'Fail');
 assert.equal(normalizeReportTitle('PR059  Manual Test'),'pr059 manual test');
 assert.equal(markerKey('PR069 Cancel 20261226 ABC'),'pr069cancel20261226abc');
 console.log('PASS: PR-069 cancellation and PR-071 offline recovery verdict rules. No live AirGo tests performed.');
 console.log('PASS: PR-057 bounded repeat outcome rules, counts and history reconciliation. No live AirGo tests performed.');
}else run().catch(e=>{console.error(clean(e.message));process.exitCode=1;});
