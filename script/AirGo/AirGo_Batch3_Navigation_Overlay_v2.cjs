'use strict';

/*
 * AirGo QA assignment — Batch 3: comparison navigation and drawing overlay.
 * Run: node --env-file="../.env.local" AirGo_Batch3_Navigation_Overlay_v2.cjs --manual-review --no-manual-fallback --continue-on-blocked
 * Optional --only=PR-031,PR-067; --manual-review for human visual checkpoints; --trace for private debugging.
 * Local credentials only. No automatic markup saving, creation/deletion or collection mutation.
 * PR-033 local request failure is opt-in; PR-072 requires an authorised disposable QA draft.
 * Use --manual-review for required physical navigation and separate markup checkpoints.
 * Review and Blocked require follow-up; neither denotes an application defect.
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const readline = require('node:readline/promises');
const { Writable } = require('node:stream');
const RUNNER_VERSION = '1.1-batch3-login-recovery';
const AIRGO_URL = 'https://airgo.airsquire.ai/';
const BASE = ['2021-03-10','2026-04-10'];
const L3='Office BLK D Level 3', L2='Office BLK D Level 2';
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const IDS=['PR-031','PR-032','PR-033','PR-034','PR-067','PR-072'];
const DESC={
 'PR-031':'Move back and forward without losing comparison',
 'PR-032':'Navigate at the end of an available path',
 'PR-033':'Handle invalid or unavailable drawing overlay without corrupting comparison',
 'PR-034':'Verify valid drawing overlay and navigation marker alignment',
 'PR-067':'Toggle VideoWalk Path display',
 'PR-072':'Handle incomplete or invalid markup drawing'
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
 assert.equal(authLocation('https://auth.airsquire.ai/login?secret=hidden'),'auth.airsquire.ai');
 assert.equal(authLocation('https://user.example.com/path?secret=hidden'),'other HTTPS host');
 assert.equal(authLocation('about:blank'),'blank/loading');
 const retryState={sameEmailPage:true,liveOtherPages:0,otherFrames:0,passwordFields:0,emailFieldCount:1,emailButtonCount:1};
 assert.equal(retryEmailAllowed(retryState),true);
 for(const change of [{sameEmailPage:false},{liveOtherPages:1},{otherFrames:1},{passwordFields:1},{emailFieldCount:0},{emailButtonCount:2}])assert.equal(retryEmailAllowed({...retryState,...change}),false);
 assert.equal(manualOutcome('y'),'Pass');
 assert.equal(manualOutcome('b'),'Blocked');
 assert.equal(manualOutcome('u'),'Review');
 assert.equal(combineManualOutcomes(['Pass','Blocked']),'Blocked');
 assert.equal(combineManualOutcomes(['Pass','Fail']),'Fail');
 assert.equal(combineManualOutcomes(['Pass','Pass']),'Pass');
 assert.equal(combineManualOutcomes(['Pass','Review']),'Review');
 assert.equal(exactAssetURL('http://example.com/plan.png'),null);
 assert.equal(exactAssetURL('https://example.com/plan.png'),'https://example.com/plan.png');
 assert.equal(exactAssetURL('https://username:password@example.com/plan.png'),null);
 assert.equal(toggleBoolean({pressed:'false'}),false);
 assert.equal(toggleBoolean({pressed:'true'}),true);
 assert.equal(toggleBoolean({pressed:null}),null);
 const im={width:680,height:840,bpp:3,pixels:Buffer.alloc(680*840*3)};
 for(let y=0;y<840;y++)for(let x=0;x<680;x++){
   const rr=((x-340)/45)**2+((y-600)/15)**2;
   if(rr<=1&&rr>=.35){const k=(y*680+x)*3;im.pixels[k]=25;im.pixels[k+1]=110;im.pixels[k+2]=177;}
 }
 const ring=detectBlueRings(im,{x:0,y:0,width:680,height:840});
 assert.equal(ring.length,1);
 assert.equal(ring[0].x,340);assert.equal(ring[0].y,600);
 // A solid blue rectangle must never be mistaken for a hollow navigation hotspot.
 for(let y=550;y<580;y++)for(let x=240;x<300;x++){const k=(y*680+x)*3;im.pixels[k]=25;im.pixels[k+1]=110;im.pixels[k+2]=177;}
 assert.equal(detectBlueRings(im,{x:0,y:0,width:680,height:840}).length,1);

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
 console.log('PASS: inherited V6 regression checks and Batch 3 outcome aggregation, URL scoping, VideoWalk toggle-state and hollow hotspot detection checks; login diagnostic redaction and retry guards. No AirGo live tests performed.');
}
if(process.argv.includes('--self-test')) {selfTest();process.exit(0);}
if(process.argv.includes('--help')) {
 console.log('Run node --env-file="../.env.local" AirGo_Batch3_Navigation_Overlay_v2.cjs --manual-review --no-manual-fallback --continue-on-blocked\nOptions: --only=PR-031,PR-067; --manual-review; --simulate-drawing-failure (exact observed drawing asset only; optionally AIRGO_DRAWING_ASSET_URL); --trace; --login-only; --baseline-only; --manual-login; --manual-baseline; --self-test. Review and Blocked are not application failures. Evidence JSON, CSV and screenshots are saved locally; trace is optional and private.');process.exit(0);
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
const out=path.resolve(process.cwd(),'airgo-batch3-'+stamp);
fs.mkdirSync(out,{recursive:true});
const results=[], events=[];
let browser,context,page,rl,trace=false,caseID='SETUP',shotSeq=0;
let authentication={status:'Not Run'},setup={status:'Not Run',evidence:[]};
const log=(msg,detail)=>{const e={time:new Date().toISOString(),case:caseID,message:clean(msg)};if(detail!==undefined)e.detail=detail;events.push(e);console.log(e.case+' | '+e.message+(detail===undefined?'':' | '+JSON.stringify(detail)));};
function save(){
 const data={suite:'AirGo Progress Reporting — Batch 3',runnerVersion:RUNNER_VERSION,runUtc:stamp,project:'AirGo 360 Live Demo',baseline:BASE,mode:loginOnly?'login-only':baselineOnly?'baseline-only':'batch',authentication,setup,
   legend:{Pass:'automated expected behaviour verified',Fail:'observable contradiction with expected behaviour',Review:'evidence collected; reviewer must decide',Blocked:'precondition or automation issue; no product failure inferred','Not Run':'not attempted after a runner/setup stop'},results,events};
 fs.writeFileSync(path.join(out,'execution-results.json'),JSON.stringify(data,null,2));
 const q=v=>'"'+String(v??'').replaceAll('"','""')+'"';
 fs.writeFileSync(path.join(out,'execution-results.csv'),[['Test Case ID','Description','Status','Actual result','Evidence files','Execution time UTC'],...results.map(r=>[r.id,DESC[r.id],r.status,r.observation,r.evidence.join('; '),r.time])].map(row=>row.map(q).join(',')).join('\r\n'),'utf8');
 const summary=['AirGo Progress Reporting — Batch 3','Runner: '+RUNNER_VERSION,'Run UTC: '+stamp,'Authentication: '+authentication.status,'Setup: '+setup.status,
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
 if(!reviewLive||!process.stdin.isTTY)return verdict('Review',automaticObservation+' Visual confirmation required: '+question,detail);
 console.log('\nReview '+caseID+': '+question+' Inspect the open browser; do not change the page unless instructed.');
 const answer=await prompt('Does the behaviour meet the expected result? [y=pass / n=fail / b=blocked (action or precondition not confirmed) / u=uncertain] ');
 const notes=await prompt('Optional observation (no sensitive information): ');
 await screenshot(ev,'manual-review');
 detail.manualReview={answer:manualOutcome(answer),notes:clean(notes)};
 return verdict(detail.manualReview.answer,automaticObservation+' Tester visual review: '+(clean(notes)||detail.manualReview.answer)+'.',detail);
}
// Batch 3: only actions supported by observable controls or a visual checkpoint.
// Canvas landmarks are evidence, not authoritative location IDs.
function paneDatesOK(s){return !!s&&s.mode==='compare'&&s.main===APR&&s.compare===FEB;}
function outcomeForDates(s){return !s?'Blocked':paneDatesOK(s)?null:'Fail';}
function combineManualOutcomes(values){
 if(values.includes('Fail'))return 'Fail';
 if(values.includes('Blocked'))return 'Blocked';
 if(values.includes('Review'))return 'Review';
 return values.length&&values.every(x=>x==='Pass')?'Pass':'Blocked';
}
function manualOutcome(s){return ({y:'Pass',yes:'Pass',n:'Fail',no:'Fail',b:'Blocked',blocked:'Blocked',u:'Review'})[String(s).trim().toLowerCase()]||'Review';}
async function checkpoint(ev,label,{strict=true}={}){
 await delay(1500);
 let state=null;
 try{state=await readyViewer(true);}catch(e){
   log('Comparison checkpoint could not confirm both date controls',{reason:clean(String(e.message).split('\n')[0])});
 }
 const file=await screenshot(ev,label);
 const snapshot={label,state,evidence:file||null};
 log('Comparison checkpoint',{label,state});
 if(strict&&!state)throw new SetupError('Both pane date controls are not verifiable at '+label+'. Check screenshot.');
 return snapshot;
}
function inconsistentDate(snapshot,detail){
 if(outcomeForDates(snapshot.state)==='Fail')return verdict('Fail','An observed navigation/control action changed the assignment capture dates.',{...detail,checkpoint:snapshot});
 return null;
}
async function stepPrompt(ev,label,instructions){
 if(!reviewLive)return {performed:false,reason:'Interactive visual action required; run with --manual-review.'};
 if(!process.stdin.isTTY)return {performed:false,reason:'Manual review requires an interactive terminal.'};
 console.log('\n'+caseID+' — '+instructions);
 console.log('Keep the assignment dates and sheet unchanged. Do not edit existing records.');
 const ans=await prompt('After the action, type d (done), b (blocked), or u (uncertain): ');
 if(!/^d$/i.test(ans)){
   await screenshot(ev,label+'-not-confirmed');
   return {performed:false,reason:/^b$/i.test(ans)?'Tester reported an unavailable action or test precondition.':'Tester did not confirm the action was performed.'};
 }
 const cp=await checkpoint(ev,label);
 return {performed:true,checkpoint:cp};
}
async function scopedNamedButton(names,side='main'){
 const vp=page.viewportSize()||{width:1440,height:900};
 const regex=new RegExp('^(?:'+names.join('|')+')$','i');
 const candidates=[];
 for(const b of await visible(page.getByRole('button',{name:regex}))){
   const box=await exposedBox(b);
   if(!box)continue;
   const right=box.x+box.width/2>=vp.width/2;
   if((side==='compare')!==right)continue;
   candidates.push({b,box});
 }
 return candidates.length===1?candidates[0]:null;
}
const FORWARD=['next viewpoint','next location','next capture point','move forward','walk forward','forward'];
const BACKWARD=['previous viewpoint','previous location','previous capture point','move backward','walk backward','backward'];
async function safeNamedNavigation(direction,ev,label){
 const ctl=await scopedNamedButton(direction==='forward'?FORWARD:BACKWARD);
 if(!ctl||!await ctl.b.isEnabled())return null;
 await ctl.b.click({trial:true,timeout:5000});
 await ctl.b.click({timeout:8000,noWaitAfter:true});
 return checkpoint(ev,label);
}
// PNG decoding needs only Node's built-ins; Playwright produces standard non-interlaced
// 8-bit RGB/RGBA PNG. Fail closed for other formats (no blind pointer action).
function decodeScreenshotPNG(buf){
 const zlib=require('node:zlib');
 const sig=Buffer.from([137,80,78,71,13,10,26,10]);
 if(!Buffer.isBuffer(buf)||!buf.subarray(0,8).equals(sig))throw new Error('Not PNG');
 let width,height,bpp,parts=[],offset=8;
 while(offset+12<=buf.length){
   const len=buf.readUInt32BE(offset),type=buf.toString('ascii',offset+4,offset+8);
   if(offset+12+len>buf.length)throw new Error('Truncated PNG');
   const data=buf.subarray(offset+8,offset+8+len);
   if(type==='IHDR'){
     width=data.readUInt32BE(0);height=data.readUInt32BE(4);bpp=data[9]===2?3:data[9]===6?4:null;
     if(!bpp||data[8]!==8||data[10]!==0||data[11]!==0||data[12]!==0||!width||!height||width*height>10000000)throw new Error('Unsupported PNG layout');
   }else if(type==='IDAT')parts.push(data);
   else if(type==='IEND')break;
   offset+=12+len;
 }
 if(!width||!height||!parts.length)throw new Error('Missing PNG data');
 const stride=width*bpp,raw=zlib.inflateSync(Buffer.concat(parts),{maxOutputLength:height*(stride+1)});
 if(raw.length!==height*(stride+1))throw new Error('Unexpected PNG scanline count');
 const pixels=Buffer.alloc(stride*height);
 const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
 for(let y=0;y<height;y++){
   const f=raw[y*(stride+1)];
   if(f>4)throw new Error('Unsupported PNG filter');
   for(let x=0;x<stride;x++){
     const k=y*stride+x,a=x>=bpp?pixels[k-bpp]:0,b=y?pixels[k-stride]:0,c=y&&x>=bpp?pixels[k-stride-bpp]:0;
     pixels[k]=(raw[y*(stride+1)+1+x]+(f===1?a:f===2?b:f===3?Math.floor((a+b)/2):f===4?paeth(a,b,c):0))&255;
   }
 }
 return {width,height,bpp,pixels};
}
function isHotspotBlue(image,x,y){
 const k=(y*image.width+x)*image.bpp,p=image.pixels;
 const r=p[k],g=p[k+1],b=p[k+2];
 return r<=115&&g>=55&&b>=105&&g-r>=27&&b-g>=24;
}
// Identify hollow blue ellipse components in the center/lower area of the actual
// panorama. Mini-map/overlay components are rejected by size, shape and live canvas hit test.
function detectBlueRings(image,box){
 const x0=Math.max(0,Math.ceil(box.x+box.width*.16)),x1=Math.min(image.width,Math.floor(box.x+box.width*.84));
 const y0=Math.max(0,Math.ceil(box.y+box.height*.52)),y1=Math.min(image.height,Math.floor(box.y+box.height*.90));
 const w=x1-x0,h=y1-y0;
 if(w<40||h<25)return [];
 const seen=new Uint8Array(w*h),mask=new Uint8Array(w*h),queue=new Int32Array(w*h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(isHotspotBlue(image,x+x0,y+y0))mask[y*w+x]=1;
 const rings=[];
 for(let i=0;i<mask.length;i++){
   if(!mask[i]||seen[i])continue;
   let head=0,tail=0,l=w,r=0,t=h,b=0;queue[tail++]=i;seen[i]=1;
   while(head<tail){
     const j=queue[head++],x=j%w,y=Math.floor(j/w);
     l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
     for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
       if(!(dx||dy))continue;
       const nx=x+dx,ny=y+dy;
       if(nx<0||nx>=w||ny<0||ny>=h)continue;
       const n=ny*w+nx;
       if(mask[n]&&!seen[n]){seen[n]=1;queue[tail++]=n;}
     }
   }
   const rw=r-l+1,rh=b-t+1,ratio=rw/rh,density=tail/(rw*rh);
   if(l===0||r===w-1||t===0||b===h-1||rw<22||rw>Math.min(180,box.width*.30)||rh<7||rh>85||ratio<1.5||ratio>8||density<.18||density>.86)continue;
   // Center region must be mostly non-blue (reject solid blue objects).
   const cx=(l+r)/2,cy=(t+b)/2;
   let hole=0,area=0;
   for(let yy=Math.ceil(cy-rh*.12);yy<=Math.floor(cy+rh*.12);yy++)for(let xx=Math.ceil(cx-rw*.18);xx<=Math.floor(cx+rw*.18);xx++){area++;if(mask[yy*w+xx])hole++;}
   if(!area||hole/area>.22)continue;
   // Require blue on both horizontal/vertical sides of the hole.
   let left=false,right=false,top=false,bottom=false,click=null,best=Infinity;
   for(let j=0;j<tail;j++){
     const x=queue[j]%w,y=Math.floor(queue[j]/w);
     if(x<cx-rw*.28&&Math.abs(y-cy)<rh*.35)left=true;
     if(x>cx+rw*.28&&Math.abs(y-cy)<rh*.35)right=true;
     if(y<cy-rh*.28&&Math.abs(x-cx)<rw*.25)top=true;
     if(y>cy+rh*.28&&Math.abs(x-cx)<rw*.25)bottom=true;
     const score=Math.abs(x-cx)+Math.abs(y-(cy+rh*.32))*2;
     if(score<best){best=score;click={x:x+x0,y:y+y0};}
   }
   if(left&&right&&top&&bottom&&click)rings.push({x:Math.round(cx+x0),y:Math.round(cy+y0),width:rw,height:rh,click});
 }
 return rings.sort((a,b)=>b.y-a.y);
}
async function canvasForwardCandidate(){
 const vp=page.viewportSize()||{width:1440,height:900};
 const panes=await panoramaCanvases(vp);
 if(panes.length!==2)return null;
 const {c,b}=panes[0];
 let rings;
 try{rings=detectBlueRings(decodeScreenshotPNG(await page.screenshot({type:'png',scale:'css',animations:'disabled',timeout:8000})),b);}
 catch(e){log('Hotspot screenshot could not be analysed',{reason:clean(String(e.message).split('\n')[0])});return null;}
 const safe=[];
 for(const r of rings){
   const hit=await c.evaluate((e,p)=>document.elementFromPoint(p.x,p.y)===e&&document.elementFromPoint(p.cx,p.cy)===e,
     {...r.click,cx:r.x,cy:r.y},{timeout:2000}).catch(()=>false);
   if(hit)safe.push(r);
 }
 log('Visible hollow blue navigation candidates',{count:safe.length,positions:safe.map(x=>({x:x.x,y:x.y,width:x.width,height:x.height}))});
 // Prefer the lowest visible ring; reject similarly placed ambiguous alternatives.
 if(!safe.length||(safe.length>1&&Math.abs(safe[0].y-safe[1].y)<12))return null;
 return {canvas:c,ring:safe[0]};
}
async function autoVisualForward(ev,label){
 // Revalidate on the current screenshot, never reuse the baseline screenshot position.
 const candidate=await canvasForwardCandidate();
 if(!candidate)return null;
 const {canvas,ring}=candidate;
 const b=await renderedBox(canvas);
 if(!b)return null;
 const position={x:ring.click.x-b.x,y:ring.click.y-b.y};
 if(position.x<1||position.y<1||position.x>=b.width||position.y>=b.height)return null;
 await canvas.click({position,trial:true,timeout:4000});
 // Trial may have moved the cursor; confirm the hit still belongs to the panorama.
 const hit=await canvas.evaluate((e,p)=>document.elementFromPoint(p.x,p.y)===e,ring.click,{timeout:2000});
 if(!hit)return null;
 log('Clicking the detected hollow blue ring once; direction and viewpoint require visual confirmation.',{x:ring.click.x,y:ring.click.y});
 await canvas.click({position,timeout:8000,noWaitAfter:true});
 return checkpoint(ev,label);
}
async function navigationStep(ev,direction,label,{allowRing=false,instruction}={}){
 const named=await safeNamedNavigation(direction,ev,label);
 if(named)return {performed:true,method:'named navigation control',checkpoint:named};
 if(direction==='forward'&&allowRing){
   const result=await autoVisualForward(ev,label);
   if(result){
     if(outcomeForDates(result.state)==='Fail')return {performed:true,method:'visually detected blue hotspot',checkpoint:result};
     if(reviewLive&&process.stdin.isTTY){
       const answer=await prompt('Did the single detected blue hotspot move to the intended forward physical viewpoint? [y/n/u] ');
       if(!/^y(es)?$/i.test(answer))return {performed:false,checkpoint:result,reason:'Tester could not confirm the intended forward viewpoint; no blind retry was attempted.',method:'visually detected blue hotspot'};
     }
     return {performed:true,method:'visually detected blue hotspot (visual direction check required without assisted mode)',checkpoint:result};
   }
 }
 return {...await stepPrompt(ev,label,instruction),method:'tester-selected visible hotspot'};
}
async function safeRotate(ev,label){
 const vp=page.viewportSize()||{width:1440,height:900},panes=await panoramaCanvases(vp);
 if(panes.length!==2)return null;
 const {c,b}=panes[0],x=b.x+b.width*.53,y=b.y+b.height*.42,dx=Math.min(110,b.width*.16);
 const hit=await c.evaluate((e,p)=>document.elementFromPoint(p.x,p.y)===e&&document.elementFromPoint(p.x-p.dx,p.y)===e,{x,y,dx},{timeout:2000}).catch(()=>false);
 if(!hit)return null;
 await page.mouse.move(x,y);await page.mouse.down();
 try{await page.mouse.move(x-dx,y,{steps:12});}finally{await page.mouse.up();}
 return checkpoint(ev,label);
}
async function askOutcome(ev,label,question){
 if(!reviewLive||!process.stdin.isTTY)return {status:'Review',notes:'Visual confirmation required: '+question};
 console.log('\n'+caseID+' — '+question);
 const answer=await prompt('Result? [y=pass / n=fail / b=blocked / u=uncertain]: ');
 const notes=await prompt('Optional observation (no sensitive information): ');
 await screenshot(ev,label);
 return {status:manualOutcome(answer),notes:clean(notes)};
}
function partialBlocked(reason,detail){return verdict('Blocked',reason+' No product defect inferred; partial evidence retained.',detail);}
async function routeButton(){
 return scopedNamedButton(['VideoWalk Path','Video Walk Path']);
}
async function routeState(button){
 const attrs=await button.b.evaluate(e=>({
   pressed:e.getAttribute('aria-pressed'),checked:e.getAttribute('aria-checked'),
   state:e.getAttribute('data-state'),title:e.getAttribute('title'),
   label:e.getAttribute('aria-label')
 }),undefined,{timeout:2000});
 return {pressed:attrs.pressed,checked:attrs.checked,state:attrs.state,title:clean(attrs.title),label:clean(attrs.label)};
}
function toggleBoolean(s){
 if(s?.pressed==='true'||s?.checked==='true')return true;
 if(s?.pressed==='false'||s?.checked==='false')return false;
 return null;
}
async function clickRouteOnce(ev,label){
 const ctl=await routeButton();
 if(!ctl||!await ctl.b.isEnabled())throw new SetupError('No unique exposed Main View VideoWalk Path button.');
 await ctl.b.click({trial:true,timeout:6000});
 await ctl.b.click({timeout:8000,noWaitAfter:true});
 const cp=await checkpoint(ev,label);
 const next=await routeButton();
 return {checkpoint:cp,control:next?await routeState(next):null};
}
function exactAssetURL(s){
 try{const u=new URL(s);return (u.protocol==='https:'&&!u.username&&!u.password)?u.href:null;}catch{return null;}
}
function requestIsAsset(r){return ['image','fetch','xhr'].includes(r.resourceType());}
function safeAssetLabel(url){
 try{const u=new URL(url);return u.hostname+' / '+(u.pathname.split('/').pop()||'(asset)').slice(0,100);}catch{return '(unidentified asset)';}
}
async function visibleDrawingCandidates(requests){
 // Read the live image positions; do not navigate to raw asset URLs or log query tokens.
 const vp=page.viewportSize()||{width:1440,height:900};
 const imgs=await page.locator('img').evaluateAll((items,viewport)=>items.map(i=>{
   const b=i.getBoundingClientRect();return {url:i.currentSrc||i.src,x:b.x,y:b.y,w:b.width,h:b.height,loaded:i.complete&&i.naturalWidth>0};
 }).filter(i=>i.loaded&&i.w>=100&&i.h>=60&&i.y>=viewport.height*.55&&i.x>=0&&i.x<viewport.width/2&&i.w<viewport.width*.4),vp);
 return [...new Set(imgs.map(i=>exactAssetURL(i.url)).filter(u=>u&&requests.has(u)))];
}
async function reloadAssignmentComparison(ev,label){
 // A reload may reset the SPA route; if it does, recover through the independently
 // verified dashboard and navigate the assignment journey once.
 await page.reload({waitUntil:'domcontentloaded',timeout:45000});
 let snapshot=null;
 const until=Date.now()+12000;
 while(Date.now()<until){
   try{snapshot=await viewerState(true);if(paneDatesOK(snapshot))break;}catch{}
   await delay(500);
 }
 if(!paneDatesOK(snapshot)){
   log('Reload did not directly restore the assignment comparison; rebuilding it from the trusted dashboard.');
   await resetForNext(ev,true,label+'-dashboard');
   floorEntries=0;
   await prepareComparison(ev);
 }
 return checkpoint(ev,label);
}
async function drawingFailureCase(ev){
 const requests=new Map();
 const observe=r=>{if(requestIsAsset(r)){const u=exactAssetURL(r.url());if(u)requests.set(u,r.resourceType());}};
 page.on('request',observe);
 let initial=null,asset=null;
 try{
   initial=await prepareComparison(ev);await checkpoint(ev,'drawing-normal-before');
   if(!process.argv.includes('--simulate-drawing-failure'))return partialBlocked('PR-033 requires explicit local drawing-failure simulation permission. Re-run with --simulate-drawing-failure and an exact verified drawing asset URL, or an authorised invalid fixture.',{initial});
   const candidates=await visibleDrawingCandidates(requests);
   log('Drawing asset candidates from visible lower-left images',{count:candidates.length});
   const supplied=process.env.AIRGO_DRAWING_ASSET_URL;
   if(supplied){
     asset=exactAssetURL(supplied);
     if(!asset||!requests.has(asset))return partialBlocked('AIRGO_DRAWING_ASSET_URL did not match a request observed in this viewer journey. No request was blocked.',{initial});
   }else if(reviewLive&&process.stdin.isTTY){
     if(candidates.length===1){
       console.log('One observed lower-left image candidate: '+safeAssetLabel(candidates[0]));
       const yes=await prompt('Confirm this is ONLY the floor-plan drawing asset (not a panorama or API): [y/N] ');
       if(/^y(es)?$/i.test(yes))asset=candidates[0];
     }
     if(!asset){
       console.log('Use Chrome DevTools Network to identify the exact floor-plan drawing request, not an entire API or host. Signed query is kept local and not written to evidence.');
       const typed=await prompt('Paste the full observed drawing asset URL, or leave blank to block this case: ');
       const u=exactAssetURL(typed);
       if(u&&requests.has(u)){
         const yes=await prompt('Confirm this exact request contains ONLY the drawing asset: [y/N] ');
         if(/^y(es)?$/i.test(yes))asset=u;
       }
     }
   }
   if(!asset)return partialBlocked('No single observed drawing asset was explicitly confirmed. No unrelated requests were intercepted.',{initial,candidateCount:candidates.length});
 }finally{page.off('request',observe);}
 const assetType=requests.get(asset);
 const matcher=u=>u.href===asset;
 let hits=0,blocked=null,restored=null,faultError=null,restoreError=null,duringReview=null;
 const handler=async route=>{
   if(exactAssetURL(route.request().url())===asset&&route.request().resourceType()===assetType){hits++;await route.abort('failed');}
   else await route.continue();
 };
 let installed=false;
 try{
   await page.route(matcher,handler);installed=true;
   log('Local interception installed for one verified drawing asset; no URL stored.',{resourceType:assetType});
   try{
     blocked=await reloadAssignmentComparison(ev,'drawing-asset-blocked');
     if(hits) duringReview=await askOutcome(ev,'drawing-blocked-review','Was the invalid/unavailable drawing clearly handled without presenting a wrong floor/marker as valid? Were panoramas usable where possible?');
   }catch(e){
     faultError='Comparison could not be re-established during the isolated asset failure.';
     await screenshot(ev,'drawing-fault-state');
     if(hits) duringReview=await askOutcome(ev,'drawing-fault-review','Inspect the recorded fault state. Was the drawing failure handled safely and without misleading plan/marker data?');
   }
 }finally{
   if(installed)await page.unroute(matcher,handler);
   log('Drawing request interception removed',{abortedRequests:hits});
   try{restored=await reloadAssignmentComparison(ev,'drawing-asset-restored');}
   catch(e){restoreError='Normal assignment comparison could not be re-established after removing interception.';await screenshot(ev,'drawing-restoration-blocked');}
 }
 const detail={initial,abortedRequests:hits,blocked,restored,faultError,restoreError,duringReview};
 if(!hits)return partialBlocked('No matching drawing request was actually intercepted after reload. The negative test state was not demonstrated.',detail);
 if(!restored)return partialBlocked('Drawing failure was injected locally, but restoration could not be verified.',detail);
 const bad=inconsistentDate(restored,detail);if(bad)return bad;
 const afterReview=await askOutcome(ev,'drawing-restored-review','After restoring normal asset loading, are the original correct floor plan and marker alignment present again?');
 detail.afterReview=afterReview;
 const status=combineManualOutcomes([duringReview?.status||'Review',afterReview.status]);
 return verdict(status,'Exactly one verified drawing asset request was targeted locally ('+hits+' blocked request(s)); the route handler was removed and assignment comparison reopened. '+(faultError||'Compare view evidence collected during the simulated failure.')+' Visual result: '+status+'.',detail);
}
async function markupCase(ev){
 const initial=await prepareComparison(ev);await checkpoint(ev,'before-markup');
 const control=await one(page.getByRole('button',{name:'Add Markup',exact:true}),'Add Markup control');
 await control.click({trial:true,timeout:6000});await control.click({timeout:8000,noWaitAfter:true});await delay(800);
 await screenshot(ev,'markup-tool-opened');
 const detail={initial,subchecks:[]};
 if(!reviewLive||!process.stdin.isTTY){
   // No drawing or save action is dispatched in non-assisted mode.
   await resetForNext(ev,true,'markup-inspection-baseline');
   return partialBlocked('Add Markup opened; the drawing tool, invalid submission and cancellation require an authorised tester to identify the disposable drawing UI. Run with --manual-review.',detail);
 }
 console.log('\nPR-072: Only work with a new disposable QA draft. Never edit or delete existing shared markup.');
 const available=await prompt('Is a drawing tool available and are disposable QA markup tests authorised? [y/N] ');
 if(!/^y(es)?$/i.test(available)){
   await resetForNext(ev,true,'markup-unavailable-baseline');
   return partialBlocked('No supported drawing tool or authorised disposable markup precondition confirmed.',detail);
 }
 console.log('\nSubcheck A — INVALID SUBMISSION: Select a drawing tool and attempt an incomplete/zero-area drawing. If a clear invalid submit action is supported, exercise it once; do not submit a valid drawing or modify shared items. If that cannot be done safely, mark Blocked. Leave any validation message visible.');
 const attemptedA=await prompt('Type d if the invalid attempt was exercised, b if blocked, u if uncertain: ');
 await screenshot(ev,'invalid-drawing-attempt');
 const a=/^d$/i.test(attemptedA)?await askOutcome(ev,'invalid-drawing-result','Was the incomplete drawing rejected/safely discarded, no invalid overlay persisted, no existing markup changed, and viewer usable?'):{status:/^b$/i.test(attemptedA)?'Blocked':'Review',notes:'Invalid submission not confirmed.'};
 detail.subchecks.push({name:'Invalid drawing submission',...a});
 if(a.status==='Fail'){
   // A product defect may have persisted a draft; do not perform any cleanup/deletion.
   detail.subchecks.push({name:'Separate drawing cancellation',status:'Not Run',notes:'Stopped after confirmed invalid-submission failure to avoid altering shared state.'});
   return verdict('Fail','Tester observed a failure during invalid drawing submission; cancellation was not attempted to avoid changing shared state.',detail);
 }
 console.log('\nBefore Subcheck B: cancel/close the current draft without saving. Return to the same comparison, then open Add Markup again for a separate new draft. Begin an incomplete drawing and use its explicit Cancel/close action (do NOT submit).');
 const attemptedB=await prompt('Type d if the separate cancellation was exercised, b if blocked, u if uncertain: ');
 await screenshot(ev,'drawing-cancellation-attempt');
 const b=/^d$/i.test(attemptedB)?await askOutcome(ev,'drawing-cancellation-result','Was the unfinished draft cancelled without persistence, with no changes to existing markups and a usable viewer?'):{status:/^b$/i.test(attemptedB)?'Blocked':'Review',notes:'Cancellation not confirmed.'};
 detail.subchecks.push({name:'Separate drawing cancellation',...b});
 console.log('Close only your unsaved draft, if still open. Leave both comparison dates unchanged.');
 await prompt('Press Enter when ready for the final comparison screenshot: ');
 const final=await checkpoint(ev,'markup-final',{strict:false});
 detail.final=final;
 const bad=inconsistentDate(final,detail);if(bad)return bad;
 let status=combineManualOutcomes([a.status,b.status]);
 if(!final.state&&status==='Pass')status='Review';
 return verdict(status,'Invalid drawing submission and separate cancellation were recorded independently: '+a.status+' / '+b.status+'. No automated save or delete was performed.',detail);
}
const tests={
 'PR-031':async ev=>{
   const initial=await prepareComparison(ev),detail={initial,actions:[]};
   await checkpoint(ev,'navigation-start');
   const sequence=[
     {direction:'forward',label:'forward-1',allowRing:true,instruction:'Click a visible forward blue navigation hotspot in Main View once.'},
     {direction:'backward',label:'backward-1',instruction:'Use the previous navigation point (turn the panorama if necessary), returning to the original physical viewpoint.'},
     {direction:'forward',label:'forward-2',instruction:'Move forward again to the same physical viewpoint reached in the first forward step.'}
   ];
   for(const step of sequence){
     const result=await navigationStep(ev,step.direction,step.label,step);
     detail.actions.push({direction:step.direction,...result});
     if(!result.performed)return partialBlocked('Required '+step.direction+' step was not confirmed: '+result.reason,detail);
     const bad=inconsistentDate(result.checkpoint,detail);if(bad)return bad;
   }
   return visualDecision(ev,'Do the first and second forward screenshots show the same physical viewpoint, with the backward screenshot returning to the original location? Confirm both pane dates and corresponding/appropriate comparison location; date labels alone do not establish movement.',detail,'Forward/backward/forward action sequence recorded with both assignment dates unchanged.');
 },
 'PR-032':async ev=>{
   const initial=await prepareComparison(ev),detail={initial};
   await checkpoint(ev,'endpoint-start');
   const endpoint=await stepPrompt(ev,'endpoint-reached','Navigate along the visible path to a real endpoint; confirm the mini-map and panorama show the endpoint, not simply a hidden hotspot.');
   detail.endpoint=endpoint;if(!endpoint.performed)return partialBlocked('A genuine path endpoint must be confirmed by the tester.',detail);
   let bad=inconsistentDate(endpoint.checkpoint,detail);if(bad)return bad;
   const attempt=await stepPrompt(ev,'beyond-endpoint-attempt','Attempt to move beyond the endpoint once using the visible navigation control. If movement is unavailable/disabled, verify that the UI prevents it without clicking arbitrary empty space.');
   detail.attempt=attempt;if(!attempt.performed)return partialBlocked('Boundary movement attempt or explicit disabled state was not confirmed.',detail);
   bad=inconsistentDate(attempt.checkpoint,detail);if(bad)return bad;
   return visualDecision(ev,'At a real path endpoint, was movement beyond the path prevented or explained without a crash, incorrect location, or stale comparison? Inspect the endpoint and final evidence.',detail,'Endpoint and beyond-endpoint attempt or disabled affordance were confirmed by the tester; dates remained correct.');
 },
 'PR-033':drawingFailureCase,
 'PR-034':async ev=>{
   const initial=await prepareComparison(ev),detail={initial};
   await checkpoint(ev,'alignment-start');
   let rotation=await safeRotate(ev,'alignment-after-rotate');
   if(!rotation){
     const manual=await stepPrompt(ev,'alignment-after-rotate','Rotate the main panorama without changing the physical location; keep the mini-maps visible.');
     if(!manual.performed)return partialBlocked('Panorama rotation could not be verified.',detail);
     rotation=manual.checkpoint;
   }
   detail.rotation=rotation;let bad=inconsistentDate(rotation,detail);if(bad)return bad;
   const move=await navigationStep(ev,'forward','alignment-after-move',{allowRing:true,instruction:'Click a visible blue path hotspot. Note the physical viewpoint and marker positions.'});
   detail.move=move;
   if(!move.performed)return partialBlocked('Required movement along the path could not be confirmed.',detail);
   bad=inconsistentDate(move.checkpoint,detail);if(bad)return bad;
   const back=await navigationStep(ev,'backward','alignment-after-return',{instruction:'Return to the original physical viewpoint and verify both mini-maps.'});
   detail.return=back;
   if(!back.performed)return partialBlocked('Return to the original physical viewpoint was not confirmed.',detail);
   bad=inconsistentDate(back.checkpoint,detail);if(bad)return bad;
   return visualDecision(ev,'Check both mini-maps before rotation, after rotation, after movement and after return. Do they keep the correct Level 3 plan, track the corresponding physical location, and avoid offset/clipping/cross-pane overlay?',detail,'Rotation, movement and return were exercised; capture dates stayed unchanged.');
 },
 'PR-067':async ev=>{
   const initial=await prepareComparison(ev),detail={initial};
   await checkpoint(ev,'path-before');
   let ctl=await routeButton();
   if(!ctl)return partialBlocked('No unique exposed Main View VideoWalk Path control was found.',detail);
   detail.controlBefore=await routeState(ctl);
   // If accessibility state explicitly indicates off, enable before exercising off/on.
   if(toggleBoolean(detail.controlBefore)===false){
     detail.initialEnable=await clickRouteOnce(ev,'path-initially-enabled');
     const bad=inconsistentDate(detail.initialEnable.checkpoint,detail);if(bad)return bad;
     if(toggleBoolean(detail.initialEnable.control)===false)return verdict('Review','The initial path enable did not update the explicit toggle state; visually verify before retrying.',detail);
   }
   detail.first=await clickRouteOnce(ev,'path-first-toggle');
   let bad=inconsistentDate(detail.first.checkpoint,detail);if(bad)return bad;
   detail.second=await clickRouteOnce(ev,'path-second-toggle');
   bad=inconsistentDate(detail.second.checkpoint,detail);if(bad)return bad;
   const offState=toggleBoolean(detail.first.control),onState=toggleBoolean(detail.second.control);
   detail.explicitToggleStates={off:offState,on:onState};
   if(offState===true||onState===false)log('Explicit toggle-state attributes were not off/on as expected; actual path visibility requires visual review.',detail.explicitToggleStates);
   return visualDecision(ev,'Confirm the route was visible before the off/on exercise, hidden during the first toggle and restored during the second. Verify same physical viewpoint, unchanged dates, correct marker and restored route alignment; check whether the other pane was affected unexpectedly.',detail,'Main View VideoWalk Path was toggled twice using the recorded accessible control; assignment dates remained unchanged.');
 },
 'PR-072':markupCase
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
  console.log('\nAirGo QA Batch 3 ('+RUNNER_VERSION+') — '+(loginOnly?'login-only verification':baselineOnly?'baseline-only verification':selected.length+' checks')+'. Evidence: '+out);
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
    try{await resetForNext(evidence, id==='PR-072'&&!await isDashboard());}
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
  else console.log('\nBatch 3 results: '+JSON.stringify(counts));
  console.log('Evidence folder: '+out+'\nShare execution-results.json, execution-results.csv and relevant screenshots after reviewing for sensitive data. Keep authenticated trace private.');
 }
}
run().catch(e=>{console.error(clean(e.message));process.exitCode=1;});
