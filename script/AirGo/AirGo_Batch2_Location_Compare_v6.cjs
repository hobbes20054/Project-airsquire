'use strict';

/*
 * AirGo QA assignment — Batch 2: location, Video Walk and split-screen comparison.
 * Run: node --env-file="../.env.local" AirGo_Batch2_Location_Compare_v6.cjs --no-manual-fallback --continue-on-blocked
 * Optional --only=PR-013,PR-024; --manual-review for human visual checkpoints; --trace for private debugging.
 * Local credentials only. No data creation, deletion, markup saving or collection creation.
 * Review and Blocked require follow-up; neither denotes an application defect.
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const readline = require('node:readline/promises');
const { Writable } = require('node:stream');
const RUNNER_VERSION = '6.0-dashboard-preflight-recovery';
const AIRGO_URL = 'https://airgo.airsquire.ai/';
const BASE = ['2021-03-10','2026-04-10'];
const L3='Office BLK D Level 3', L2='Office BLK D Level 2';
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const IDS=['PR-013','PR-016','PR-018','PR-022','PR-024','PR-025','PR-026','PR-027','PR-028'];
const DESC={
 'PR-013':'Switch locations/floors and verify active context',
 'PR-016':'Video Walk without explicit capture selection',
 'PR-018':'Return to dashboard from Video Walk and reopen',
 'PR-022':'Compare View without capture date',
 'PR-024':'Change only compare date',
 'PR-025':'Toggle split-screen mode',
 'PR-026':'Panorama orientation across compare date changes',
 'PR-027':'Unavailable matching capture',
 'PR-028':'Split-screen visual controls and layout'
};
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
 console.log('PASS: date/range, calendar, viewer verdict, dashboard readiness, active-detail context, split-pane layout and full/split capture-menu labels and scoped row regression checks. No AirGo live tests performed.');
}
if(process.argv.includes('--self-test')) {selfTest();process.exit(0);}
if(process.argv.includes('--help')) {
 console.log('Run node --env-file="../.env.local" AirGo_Batch2_Location_Compare_v6.cjs --no-manual-fallback --continue-on-blocked\nOptions: --only=PR-013,PR-024; --manual-review; --trace; --login-only; --baseline-only; --manual-login; --manual-baseline; --self-test. Review and Blocked are not application failures. Evidence JSON, CSV and screenshots are saved locally; trace is optional and private.');process.exit(0);
}
const loginOnly=process.argv.includes('--login-only');
const baselineOnly=process.argv.includes('--baseline-only');
if(loginOnly&&baselineOnly){console.error('Choose --login-only or --baseline-only, not both.');process.exit(2);}
if(loginOnly&&process.argv.includes('--manual-login')){console.error('--login-only verifies automatic login; do not combine it with --manual-login.');process.exit(2);}
const only=process.argv.find(x=>x.startsWith('--only='))?.slice(7).split(',');
if(only&&only.some(x=>!IDS.includes(x))){console.error('Unknown case ID in --only. Valid IDs: '+IDS.join(', '));process.exit(2);}
const selected=loginOnly||baselineOnly?[]:only?IDS.filter(x=>only.includes(x)):IDS;
if(!loginOnly&&!baselineOnly&&!selected.length){console.error('No valid batch case IDs selected.');process.exit(2);}
const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
const out=path.resolve(process.cwd(),'airgo-batch2-'+stamp);
fs.mkdirSync(out,{recursive:true});
const results=[], events=[];
let browser,context,page,rl,trace=false,caseID='SETUP',shotSeq=0;
let authentication={status:'Not Run'},setup={status:'Not Run',evidence:[]};
const log=(msg,detail)=>{const e={time:new Date().toISOString(),case:caseID,message:clean(msg)};if(detail!==undefined)e.detail=detail;events.push(e);console.log(e.case+' | '+e.message+(detail===undefined?'':' | '+JSON.stringify(detail)));};
function save(){
 const data={suite:'AirGo Progress Reporting — Batch 2',runnerVersion:RUNNER_VERSION,runUtc:stamp,project:'AirGo 360 Live Demo',baseline:BASE,mode:loginOnly?'login-only':baselineOnly?'baseline-only':'batch',authentication,setup,
   legend:{Pass:'automated expected behaviour verified',Fail:'observable contradiction with expected behaviour',Review:'evidence collected; reviewer must decide',Blocked:'precondition or automation issue; no product failure inferred','Not Run':'not attempted after a runner/setup stop'},results,events};
 fs.writeFileSync(path.join(out,'execution-results.json'),JSON.stringify(data,null,2));
 const q=v=>'"'+String(v??'').replaceAll('"','""')+'"';
 fs.writeFileSync(path.join(out,'execution-results.csv'),[['Test Case ID','Description','Status','Actual result','Evidence files','Execution time UTC'],...results.map(r=>[r.id,DESC[r.id],r.status,r.observation,r.evidence.join('; '),r.time])].map(row=>row.map(q).join(',')).join('\r\n'),'utf8');
 const summary=['AirGo Progress Reporting — Batch 2','Runner: '+RUNNER_VERSION,'Run UTC: '+stamp,'Setup: '+setup.status,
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
async function visualDecision(ev,question,detail,automaticObservation){
 if(!reviewLive)return verdict('Review',automaticObservation+' Visual confirmation required: '+question,detail);
 console.log('\nReview '+caseID+': '+question+' Inspect the open browser; do not change the page unless instructed.');
 const answer=await prompt('Does the behaviour meet the expected result? [y/n/u (uncertain)] ');
 const notes=await prompt('Optional observation (no sensitive information): ');
 await screenshot(ev,'manual-review');
 detail.manualReview={answer:/^y(es)?$/i.test(answer)?'Pass':/^n(o)?$/i.test(answer)?'Fail':'Review',notes:clean(notes)};
 return verdict(detail.manualReview.answer,automaticObservation+' Tester visual review: '+(clean(notes)||detail.manualReview.answer)+'.',detail);
}
const tests={
 'PR-013':async(ev)=>{
   const a=await enterFloor(L3,ev);await backOnce();await checkEventually(isDashboard,'Dashboard did not return after Level 3.');
   const b=await enterFloor(L2,ev);await backOnce();await checkEventually(isDashboard,'Dashboard did not return after Level 2.');
   const c=await enterFloor(L3,ev);
   if(![a,b,c].every(floorMatches))return verdict('Fail','Floor label or latest capture date was inconsistent when switching floors.',{a,b,c});
   return visualDecision(ev,'Do the three detail screenshots show the correct floor plan and results for Level 3, Level 2, then Level 3, with no cross-location data?',{a,b,c},'Floor labels and known latest capture dates tracked the three selected locations.');
 },
 'PR-016':async(ev)=>{
   const info=await enterFloor(L3,ev);
   if(!floorMatches(info))throw new SetupError('Level 3 context is not confirmed.');
   const generic=await visible(btn('Video Walk'));
   const exactCaptures=await visible(captureButton());
   await screenshot(ev,'before-explicit-capture-selection');
   if(generic.length===1&&!(await generic[0].isEnabled()))return verdict('Pass','Video Walk was disabled before explicit capture selection.',{info});
   if(generic.length===1&&exactCaptures.length===0){
     await generic[0].click({timeout:8000});
     await delay(2000);await screenshot(ev,'generic-video-walk-attempt');
     if(await hasSingle()){
       const s=await readyViewer(false);
       if(!s.main)return verdict('Fail','Video Walk opened without an identified date.',{info,s});
       return visualDecision(ev,'Is the auto-selected capture clearly identified and correct for the selected location?',{info,s},'Video Walk opened with a visible capture date.');
     }
     return verdict('Review','Generic Video Walk action performed; check whether UI prevented opening until a capture is chosen.',{info});
   }
   if(exactCaptures.length===1&&info.videoWalkVisible){
     const s=await openDatedWalk(ev);
     if(s.main!==APR)return verdict('Fail','Explicit dated default Video Walk opened a different date.',{info,s});
     return visualDecision(ev,'Before opening, was the default capture explicitly identified and was there no ambiguous undated Video Walk action?',{info,s},'A dated 10 Apr 2026, 10:26 capture was available and opened in the viewer; an unselected state could not be forced safely.');
   }
   return verdict('Blocked','Could not identify a unique generic action or explicit default capture to exercise.',{info});
 },
 'PR-018':async(ev)=>{
   const before=await openWalk(ev);
   const route=await returnViaBack(ev);
   const dash=await dashboard();
   const retained=eq(dash.range,BASE)&&dash.cards.some(c=>c.label.includes(L3)&&c.dates.includes(APR));
   if(!retained){await baseline();await screenshot(ev,'user-context-restored');}
   const restored=await dashboard();
   if(!restored.cards.some(c=>c.label.includes(L3)&&c.dates.includes(APR)))return verdict('Fail','Known Level 3 capture could not be recovered after returning to the dashboard.',{before,route,retained,range:restored.range});
   const after=await openWalk(ev);
   if(after.main!==before.main)return verdict('Fail','Reopened Video Walk showed a different date.',{before,after,route,retained});
   return visualDecision(ev,'Did Back navigation behave predictably, and does the reopened capture show the same location/scene?',{before,after,route,retained,returnedRange:dash.range},'Back returned to Progress Overview; the same dated capture was reopened. Dashboard range '+(retained?'was retained':'was restored explicitly')+'.');
 },
 'PR-022':async(ev)=>{
   const before=await prepareComparison(ev);
   const control=await openDateMenu('compare');const options=await waitMenu();
   await screenshot(ev,'compare-menu-before-no-selection');
   // Only inspect clear controls within the displayed date selector/menu; never clear unrelated UI.
   const blankControls=await visible(page.getByRole('button',{name:/^(?:clear (?:date|selection)|remove date|no date|clear)$/i}));
   if(blankControls.length===1){
     // Uniquely visible date-related button, while the compare capture menu is open.
     const name=clean(await blankControls[0].innerText());
     const attr=await blankControls[0].getAttribute('aria-label');
     if(/date|selection/i.test(name+' '+(attr||''))&&await blankControls[0].isEnabled()){
       await blankControls[0].click({timeout:5000});await delay(2000);await screenshot(ev,'compare-after-clear');
       const after=await viewerState(true);
       const controls=await dateControls();
       const vw=page.viewportSize()?.width||1440;
       const mainControls=controls.filter(c=>c.box.x+c.box.width/2<vw*.5);
       if(mainControls.length===1&&mainControls[0].date!==APR)return verdict('Fail','Clearing the compare date also changed the main date.',{before,after});
       if(mainControls.length!==1)return verdict('Review','Date-clear action was exercised but the main date could not be uniquely verified; inspect evidence.',{before,after});
       let collectionMenuInspected=false;
       if(await hasCompare()&&controls.length===1){
         const c=await visible(page.getByRole('button',{name:/Collections/i}));
         if(c.length===1&&await c[0].isEnabled()){
           await c[0].click({timeout:5000});await delay(800);await screenshot(ev,'collection-menu-missing-compare-date');
           collectionMenuInspected=true;
           // Only the top-level menu is inspected. No collection action is submitted.
           await page.keyboard.press('Escape');
         }
       }
       return visualDecision(ev,'If Compare View has no capture date, is the missing selection clearly handled and are collection actions guarded appropriately? Inspect only; do not create or save a collection.',{before,after,remainingDateControls:controls.map(x=>x.date),collectionMenuInspected},'The explicit date-clear control was exercised.');
     }
   }
   await closeDateMenu(control);const after=await readyViewer(true);await screenshot(ev,'menu-dismissed-no-selection');
   if(after.main!==before.main||after.compare!==before.compare)return verdict('Fail','Dismissing the date menu without choosing a date changed an active date.',{before,after});
   return verdict('Review','Dismissing the compare date menu retained both dates. No uniquely identified date-clear action was available; verify whether the menu prevents an empty selection (including scrollable options).',{before,after,options});
 },
 'PR-024':async(ev)=>{
   const single=await openWalk(ev);
   if(single.main!==APR)throw new SetupError('Single viewer date is not 10 Apr 2026.');
   const initial=await toggleSplit(true,ev);
   if(initial.main!==single.main)return verdict('Fail','Opening split view changed the main capture date.',{single,initial});
   // The visible Near Main list contains Feb 27 and May 16. Establish Feb
   // as the comparison baseline rather than requiring the main date to be
   // selectable in the comparison list.
   let baseline=initial,setupTransition=null;
   if(initial.compare!==FEB){
     setupTransition=await selectCompareDate(FEB,ev);
     const bad=transitionVerdict(setupTransition);if(bad)return bad;
     baseline=setupTransition.after;
     if(baseline.compare!==FEB||baseline.main!==APR)return verdict('Fail','The first independent compare-date selection did not retain the main date.',{initial,setupTransition});
   }
   const change=await selectCompareDate(MAY,ev);
   const f=transitionVerdict(change);if(f)return f;
   if(!change.changed||change.after.compare===baseline.compare)return verdict('Blocked','No actual independent right-date transition was exercised.',{initial,setupTransition,baseline,change});
   const after=await selectCompareDate(FEB,ev);
   const g=transitionVerdict(after);if(g)return g;
   if(!after.changed||after.after.compare!==baseline.compare)return verdict('Blocked','The established compare baseline could not be restored.',{initial,setupTransition,baseline,change,restore:after});
   return visualDecision(ev,'Did only the right panorama update while the left remained unchanged, and did the comparison scene restore?',{initial,setupTransition,baseline,change,restore:after},'Main date remained '+baseline.main+' while the right capture changed from '+baseline.compare+' to '+change.after.compare+' and restored to '+after.after.compare+'.');
 },
 'PR-025':async(ev)=>{
   const before=await prepareComparison(ev);const single=await toggleSplit(false,ev);
   if(single.main!==before.main)return verdict('Fail','Exiting split screen changed the main capture date.',{before,single});
   const again=await toggleSplit(true,ev);
   if(again.main!==before.main)return verdict('Fail','Re-entering split screen changed the main capture date.',{before,single,again});
   return visualDecision(ev,'Is the main scene preserved on exit/re-entry? Is the right-hand view retained or clearly reinitialised to a valid matching capture?',{before,single,again},'Main date retained through single and split modes; compare date after re-entry: '+again.compare+'.');
 },
 'PR-026':async(ev)=>{
   const before=await prepareComparison(ev);
   const vp=page.viewportSize()||await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
   const boxes=await panoramaCanvases(vp);
   if(boxes.length!==2)throw new SetupError('Two distinct panorama canvases were not available for a safe drag.');
   const {c,b}=boxes[0];const x=b.x+b.width*.53,y=b.y+b.height*.42;
   const hit=await c.evaluate((e,p)=>document.elementFromPoint(p.x,p.y)===e,{x,y});
   if(!hit)throw new SetupError('Main panorama drag point is covered by an overlay; no drag attempted.');
   await screenshot(ev,'orientation-before');
   await page.mouse.move(x,y);await page.mouse.down();try{await page.mouse.move(x-Math.min(110,b.width*.16),y,{steps:12});}finally{await page.mouse.up();}
   await delay(1800);await screenshot(ev,'orientation-after-drag');
   const postDrag=await readyViewer(true);
   if(postDrag.main!==before.main||postDrag.compare!==before.compare)return verdict('Fail','Rotating panorama unexpectedly changed a capture date.',{before,postDrag});
   const changed=await selectCompareDate(MAY,ev,{alternate:true});const f=transitionVerdict(changed);if(f)return f;
   const restored=await selectCompareDate(FEB,ev);const g=transitionVerdict(restored);if(g)return g;
   return visualDecision(ev,'Does the dragged view retain a sensible orientation and alignment across right-date changes? Check the current lock/sync setting and recognizable scene features.',{before,postDrag,changed,restored},'Panorama drag and compare-date transitions completed with stable date labels.');
 },
 'PR-027':async(ev)=>{
   const initial=await prepareComparison(ev);
   const change=await selectCompareDate(MAY,ev,{alternate:true});
   const bad=change.selection?transitionVerdict(change):null;if(bad)return bad;
   let s=change.after||initial;
   if(reviewLive&&!s.missingState){
     console.log('PR-027: In the browser, locate a real unmatched viewpoint using the date/location controls. Do not create data or simulate network failure.');
     await prompt('Press Enter after locating the missing match, or if no matching test data exists: ');
     s=await viewerState(true)||s;
     await screenshot(ev,'manual-unmatched-checkpoint');
   }
   if(!s.missingState){
     return verdict('Blocked','No explicit unavailable-matching-capture state was found on the exercised dates. A real unmatched viewpoint/date pair is required; absence of test data is not a defect.',{initial,change,observed:s});
   }
   if(s.main!==APR)return verdict('Review','A missing-capture message was visible, but the main pane date changed; verify the viewpoint selection and message scope.',{initial,change,observed:s});
   await screenshot(ev,'unavailable-matching-capture');
   return visualDecision(ev,'Confirm the missing-match notice belongs to Compare View, no stale panorama is presented as current, and Main View remains usable.',{initial,change,observed:s},'Explicit missing-capture text observed: '+s.missingState+'.');
 },
 'PR-028':async(ev)=>{
   const state=await prepareComparison(ev);await screenshot(ev,'both-pane-controls');
   const inspected=[];
   for(const side of ['main','compare']){
     const control=await openDateMenu(side);const options=await waitMenu();await screenshot(ev,side+'-date-dropdown');await closeDateMenu(control);inspected.push({side,visibleDatedOptions:options.length});
   }
   const collections=await visible(page.getByRole('button',{name:/Collections/i}));
   if(collections.length===1){
     await collections[0].click({timeout:8000});await delay(800);await screenshot(ev,'collections-menu');
     // Dismiss with Escape; never choose Add to Collection or submit.
     await page.keyboard.press('Escape');await delay(500);
     inspected.push({control:'Collections',opened:true});
   }else inspected.push({control:'Collections',opened:false});
   const final=await readyViewer(true);
   if(final.main!==state.main||final.compare!==state.compare)return verdict('Fail','Opening/dismissing viewer controls unexpectedly changed a pane date.',{state,inspected,final});
   return visualDecision(ev,'Are Main View and Compare View labels, dates, capture maps, centre lock/orientation buttons and Collections visually clear, correctly placed and functional? Inspect screenshots for overlap and unclear icons.',{state,inspected,final},'Both independent date menus were inspected and active dates stayed stable.');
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
async function findPasswordForm(timeout=35000){
 const deadline=Date.now()+timeout;
 while(Date.now()<deadline){
   const candidates=[];
   for(const p of context.pages()){
     if(p.isClosed())continue;
     for(const frame of p.frames()){
       try{
         const submit=await visible(frame.getByRole('button',{name:'Log In',exact:true}));
         if(submit.length!==1)continue;
         // Use the selectors from the user's Playwright recording first.
         const selectors=[
           frame.getByRole('textbox',{name:'Password',exact:true}),
           frame.getByLabel('Password',{exact:true}),
           frame.getByPlaceholder('Password',{exact:true}),
           frame.locator('input[type="password"]')
         ];
         for(const selector of selectors){
           const matches=await visible(selector);
           if(matches.length===1){
             if(await matches[0].isEditable({timeout:1000}))candidates.push({p,frame,pw:matches[0],submit:submit[0]});
             break;
           }
           if(matches.length>1)break;
         }
       }catch{/* A popup or frame can navigate or close while authentication is loading. */}
     }
   }
   if(candidates.length===1)return candidates[0];
   await delay(250);
 }
 throw new SetupError('No unique visible Password field and Log In button appeared in any open tab or frame within 35 seconds.');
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
  await field.fill(credentials.email);
  stage='open email login popup';
  await page.getByRole('button',{name:/Login\/Signup with Email/i}).click({timeout:10000});
  log('Email login button clicked; locating the password form in open tabs and frames.');
  stage='locate password form';
  const form=await findPasswordForm();
  const origin=new URL(form.frame.url());
  if(origin.protocol!=='https:')throw new SetupError('Sign-in form is not HTTPS.');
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
  console.log('\nAirGo QA Batch 2 ('+RUNNER_VERSION+') — '+(loginOnly?'login-only verification':baselineOnly?'baseline-only verification':selected.length+' checks')+'. Evidence: '+out);
  try{browser=await chromium.launch({channel:'chrome',headless:false});}catch{log('Installed Chrome unavailable; trying Playwright Chromium.');browser=await chromium.launch({headless:false});}
  context=await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:false});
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
    try{await resetForNext(evidence);}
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
  else console.log('\nBatch 2 results: '+JSON.stringify(counts));
  console.log('Evidence folder: '+out+'\nShare execution-results.json, execution-results.csv and relevant screenshots after reviewing for sensitive data. Keep authenticated trace private.');
 }
}
run().catch(e=>{console.error(clean(e.message));process.exitCode=1;});
