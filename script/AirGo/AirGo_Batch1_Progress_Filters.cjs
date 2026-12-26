'use strict';

/*
 * AirGo QA assignment — Batch 1: date filters and dashboard controls.
 * Run: node AirGo_Batch1_Progress_Filters.cjs
 * Self-test: node AirGo_Batch1_Progress_Filters.cjs --self-test
 * Prompts locally for credentials (masked password), signs in, opens the project and establishes the baseline.
 * Optional --login-only: verify automatic login and dashboard access, without opening date controls.
 * Optional --baseline-only: automatically verify the assignment date range without executing a test case.
 * Optional --manual-login: use manual browser login/setup when authentication or locators differ.
 * Optional --continue-on-blocked: reload and verify the baseline once before moving to the next independent case.
 * Does not send email, create/delete collections, alter project data, or store credentials.
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const readline = require('node:readline/promises');
const { Writable } = require('node:stream');
const AIRGO_URL = 'https://airgo.airsquire.ai/';
const BASE = ['2021-03-10','2026-04-10'];
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const IDS = ['PR-005','PR-006','PR-007','PR-008','PR-009','PR-010','PR-011','PR-060','PR-064','PR-066'];
const DESC = {
 'PR-005':'Missing start date','PR-006':'Missing end date','PR-007':'Both dates unselected',
 'PR-008':'Inverted date range','PR-009':'Single-day range','PR-010':'Empty date range',
 'PR-011':'Refresh card data','PR-060':'Standard desktop viewport','PR-064':'Keyboard accessibility',
 'PR-066':'Date preset and custom restore'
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
 console.log('PASS: parser, calendar transition and preset checks. No AirGo live tests performed in self-test mode.');
}
if(process.argv.includes('--self-test')) {selfTest();process.exit(0);}
if(process.argv.includes('--help')) {
 console.log('Run node AirGo_Batch1_Progress_Filters.cjs; enter credentials locally, or set AIRGO_EMAIL and AIRGO_PASSWORD before launch. Optional --login-only (authentication smoke test only), --baseline-only (calendar setup only), --manual-login, --manual-baseline, --no-manual-fallback, --continue-on-blocked, --only=PR-005,PR-006. Stops on unexpected picker/setup error. The output folder contains result JSON, CSV, screenshots and trace (starts after sign-in). Review evidence before sharing. Never share the password or authenticated trace.');process.exit(0);
}
const loginOnly=process.argv.includes('--login-only');
const baselineOnly=process.argv.includes('--baseline-only');
if(loginOnly&&baselineOnly){console.error('Choose --login-only or --baseline-only, not both.');process.exit(2);}
if(loginOnly&&process.argv.includes('--manual-login')){console.error('--login-only verifies automatic login; do not combine it with --manual-login.');process.exit(2);}
const only=process.argv.find(x=>x.startsWith('--only='))?.slice(7).split(',');
const selected=loginOnly||baselineOnly?[]:only?IDS.filter(x=>only.includes(x)):IDS;
if(!loginOnly&&!baselineOnly&&!selected.length){console.error('No valid batch case IDs selected.');process.exit(2);}
const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
const out=path.resolve(process.cwd(),'airgo-batch1-'+stamp);
fs.mkdirSync(out,{recursive:true});
const results=[], events=[];
let browser,context,page,rl,trace=false,caseID='SETUP',shotSeq=0;
let authentication={status:'Not Run'},setup={status:'Not Run',evidence:[]};
const log=(msg,detail)=>{const e={time:new Date().toISOString(),case:caseID,message:clean(msg)};if(detail!==undefined)e.detail=detail;events.push(e);console.log(e.case+' | '+e.message+(detail===undefined?'':' | '+JSON.stringify(detail)));};
function save(){
 const data={suite:'AirGo Progress Reporting — Batch 1',runUtc:stamp,project:'AirGo 360 Live Demo',baseline:BASE,mode:loginOnly?'login-only':baselineOnly?'baseline-only':'batch',authentication,setup,
   legend:{Pass:'automated expected behaviour verified',Fail:'observable contradiction with expected behaviour',Review:'evidence collected; reviewer must decide',Blocked:'precondition or automation issue; no product failure inferred','Not Run':'not attempted after a runner/setup stop'},results,events};
 fs.writeFileSync(path.join(out,'execution-results.json'),JSON.stringify(data,null,2));
 const q=v=>'"'+String(v??'').replaceAll('"','""')+'"';
 fs.writeFileSync(path.join(out,'execution-results.csv'),[['Test Case ID','Description','Status','Actual result','Evidence files','Execution time UTC'],...results.map(r=>[r.id,DESC[r.id],r.status,r.observation,r.evidence.join('; '),r.time])].map(row=>row.map(q).join(',')).join('\r\n'),'utf8');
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
 return {range,label,cards,empty,captureCount:count?Number(count[1]):null,latestCapture:latest?dateInText(latest[1])[0]??null:null,officeVisible:/Office BLK D Level 3/i.test(body)};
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
 const d=await dashboard();
 if(eq(d.range,BASE))return d;
 const r=await setRange(BASE);
 if(!eq(r.dashboard.range,BASE))throw new SetupError('Cannot restore baseline; actual label: '+r.dashboard.label);
 return r.dashboard;
}
async function tryClear(i,{blur=true,focusOnly=false}={}){
 // The previous field may have just been cleared; wait for its calendar to leave.
 await waitCalendarClosed();
 const f=(await pickerFields())[i]; const before=await f.inputValue({timeout:2000});
 log('Attempting to clear '+(i===0?'start':'end')+' date');
 if(focusOnly)await f.focus();else await f.click();
 // Use only user-facing controls or keyboard. No DOM mutation or API bypass.
 let clearFound=false;
 await f.hover().catch(()=>{});
 let group=f.locator('xpath=ancestor::*[contains(@class,"ant-picker") and not(contains(@class,"ant-picker-input"))][1]');
 const clears=await visible(group.locator('.ant-picker-clear,[aria-label="close-circle"],[title="Clear"],[aria-label="Clear"]'));
 if(clears.length===1){await clears[0].click();clearFound=true;}
 else {await f.press('ControlOrMeta+a').catch(()=>{});await f.press('Backspace').catch(()=>{});if(blur)await f.press('Tab').catch(()=>{});}
 const after=await f.inputValue({timeout:1500}).catch(()=>null);
 return {index:i,before,after,clearFound,readonly:await f.evaluate(e=>e.readOnly).catch(()=>null)};
}
async function checkMissing(indices,ev){
 const d0=await baseline();await openPicker();
 const clear=[];for(const i of indices){clear.push(await tryClear(i));if((await visible(input())).length!==2){ev.push(await shot('picker-dismissed'));return {...verdict('Review','Date picker dismissed during the clear attempt. No further clicks were made; review the active range and validation.',{clear,dashboard:await dashboard()}),halt:true};}}
 const v=await values();ev.push(await shot('after-clear-attempt'));
 let a=await applyPicker();ev.push(await shot('after-apply'));
 const d=await dashboard();
 const stillOpen=(await visible(input())).length>0;
 if(stillOpen)await closePicker();
 log('Missing-date observations',{clear,values:v,apply:a,range:d.range});
 if(d.range&&d.range[0]>d.range[1])return verdict('Fail','Invalid inverted range was applied.',{clear,values:v,apply:a,dashboard:d});
 if(clear.every(x=>x.after===x.before)&&clear.every(x=>x.readonly===true)&&eq(d.range,d0.range))
   return verdict('Pass','Date clearing was prevented by read-only fields; the valid applied range remained unchanged.',{clear,values:v,apply:a,dashboard:d});
 if(a.disabled && eq(d.range,d0.range))
   return verdict('Pass','Apply was disabled after the incomplete selection; prior valid range remained unchanged.',{clear,values:v,apply:a,dashboard:d});
 if(eq(d.range,d0.range)&&stillOpen)
   return verdict('Review','Apply left the original valid range and picker open. Review screenshot for explicit validation/feedback.',{clear,values:v,apply:a,dashboard:d});
 return verdict('Review','Date-clear attempt recorded. Check actual range, validation or documented open-ended behaviour in screenshots; automated evidence alone is insufficient.',{clear,values:v,apply:a,dashboard:d});
}
// Read the two visible draft fields and Apply state together, without triggering a blur
// or mutating state. This prevents sampling one field before a popover transition and
// another field after it. No hidden field is treated as evidence.
async function readDateDraft(){
 return page.evaluate(()=>{
   const shown=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';};
   const fields=[...document.querySelectorAll('input[placeholder="Select date"]')].filter(shown).map(e=>({value:e.value,readonly:e.readOnly,disabled:e.disabled}));
   const applies=[...document.querySelectorAll('button,[role="button"]')].filter(e=>shown(e)&&(e.textContent??'').trim()==='Apply').map(e=>({disabled:!!e.disabled||e.getAttribute('aria-disabled')==='true'}));
   return {fields,applies};
 });
}
async function checkBothMissing(ev){
 const previous=await baseline();
 await openPicker();
 const clear=[];
 let first=null,second=null,applied={clicked:false,disabled:null},reopened=null,issue=null;
 try{
   clear.push(await tryClear(0));first=await readDateDraft();
   log('PR-007 draft after first clear',first);ev.push(await shot('first-field-clear'));
   if(first.fields.length!==2)throw new SetupError('Range popover closed before second field could be cleared.');
   // The preceding Tab has already moved focus; avoid the extra end-field click
   // and the final Tab that dismissed the outer picker in the supplied trace.
   clear.push(await tryClear(1,{blur:false,focusOnly:true}));
   second=await readDateDraft();log('PR-007 draft after second clear',second);
   ev.push(await shot('both-clear-attempt'));
   if(second.fields.length===2&&second.applies.length===1){
     applied.disabled=second.applies[0].disabled;
     if(!applied.disabled){
       const controls=await visible(apply());
       if(controls.length!==1)throw new SetupError('Apply changed visibility before action.');
       await controls[0].click({timeout:5000});applied.clicked=true;
       await waitDashboardReady();
     }
   }else issue='The range popover or Apply control was not visible after the second clear.';
 }catch(e){
   issue=clean(e.message.split('\n')[0]);
   log('PR-007 clear/Apply observation incomplete: '+issue);
   ev.push(await shot('partial-observation'));
 }
 // An orphaned calendar can remain visible after the parent popover closes.
 // Dismiss the observed state once, then explicitly close/reopen as required by this case.
 if((await visible(input())).length>0)await closePicker();
 if((await visible(page.locator(ALL_DATE_PANELS))).length){
   log('Dismissing remaining date calendar with Escape once');
   await page.keyboard.press('Escape');await waitCalendarClosed();
 }
 const after=await dashboard();
 await openPicker();reopened=await readDateDraft();ev.push(await shot('picker-reopened'));
 await closePicker();
 const final=await dashboard();
 const bothBlank=second?.fields.length===2&&second.fields.every(f=>f.value.trim()==='');
 const originalRetained=eq(after.range,previous.range)&&eq(final.range,previous.range);
 log('PR-007 final observations',{clear,first,second,applied,issue,reopened,range:final.range});
 const detail={clear,first,second,applied,issue,reopened,after,final};
 if(after.range&&after.range[0]>after.range[1])return verdict('Fail','Invalid inverted active date range was applied.',detail);
 if(bothBlank&&applied.disabled===true&&originalRetained&&reopened.fields.length===2)
   return verdict('Pass','Both date fields were observed empty simultaneously; Apply was disabled, the original valid range was retained, and the picker reopened.',detail);
 if(clear.length===2&&clear.every(x=>x.readonly===true&&x.before===x.after)&&originalRetained&&reopened.fields.length===2)
   return verdict('Pass','Both date clear attempts were prevented by read-only controls; the prior range remained unchanged.',detail);
 return verdict('Review','Both-date clearing attempted. '+(issue?issue+' ':'')+(bothBlank?'Both fields were observed blank; ':'Both fields were not confirmed blank simultaneously; ')+'compare the observed Apply state, reopened fields and active range. Do not infer a product failure from automation alone.',detail);
}
const tests={
 'PR-005':ev=>checkMissing([0],ev),
 'PR-006':ev=>checkMissing([1],ev),
 'PR-007':ev=>checkBothMissing(ev),
 'PR-008':async ev=>{
   await baseline();await openPicker();
   const first=await selectDate(0,BASE[1]);
   if(!first.chosen)throw new SetupError('Could not establish 10 Apr 2026 as start date.');
   const inv=await selectDate(1,BASE[0]);ev.push(await shot('inverted-end-attempt'));
   if(inv.disabled){await closePicker();return verdict('Pass','Earlier end-date calendar cell was explicitly disabled after selecting the later start.',{first,inv});}
   const a=await applyPicker();const d=await dashboard();ev.push(await shot('after-apply'));
   if(d.range&&d.range[0]>d.range[1])return verdict('Fail','Applied range has start later than end.',{a,d});
   if(a.disabled)return verdict('Pass','Apply disabled for inverted selection.',{a,d});
   return verdict('Review','No inverted active interval observed; inspect screenshots to determine explicit correction or validation.',{a,d});
 },
 'PR-009':async ev=>{
   await baseline();const r=await setRange([BASE[1],BASE[1]]);ev.push(await shot('single-day'));
   const c=r.dashboard.cards;
   if(eq(r.dashboard.range,[BASE[1],BASE[1]])){
    const bad=c.flatMap(x=>x.dates).filter(x=>x!==BASE[1]);
    if(bad.length)return verdict('Review','Single-day range applied; candidate card date differs. Inspect whether dates are latest-capture metadata.',{r,bad});
    if(c.length&&c.some(x=>x.dates.includes(BASE[1])))return verdict('Review','Single-day range applied and collected candidate card dates match 10 Apr. Review screenshot to confirm every capture card is in range.',{r});
    return verdict('Review','Single-day filter applied; screenshot needed to verify matching capture data.',{r});
   }
   return verdict('Review','Single-day range not applied; verify explicit minimum range or disabled date selection.',{r});
 },
 'PR-010':async ev=>{
   await baseline();const r=await setRange([BASE[0],BASE[0]]);ev.push(await shot('candidate-empty-day'));
   if(!eq(r.dashboard.range,[BASE[0],BASE[0]]))return verdict('Blocked','Could not apply candidate empty single-day range. A known empty valid interval must be identified.',{r});
   if(r.dashboard.empty&&r.dashboard.cards.length===0)return verdict('Pass','Applied candidate day with explicit empty-results message and no identified capture cards.',{r});
   return verdict('Review','Candidate day applied, but no unambiguous empty state was detected. If captures are legitimate, choose a different interval; do not infer a defect.',{r});
 },
 'PR-011':async ev=>{
   await baseline();const before=await fullDashboard();ev.push(await shot('baseline'));
   const narrowed=[BASE[0],'2026-02-27'];const r=await setRange(narrowed);
   r.dashboard=await fullDashboard();ev.push(await shot('narrow-range'));
   if(!eq(r.dashboard.range,narrowed))return verdict('Blocked','Narrow range did not apply; cannot assert refreshed cards.',{before,r});
   await baseline();const restored=await fullDashboard();ev.push(await shot('restored-baseline'));
   const stats={before:coverage(before),narrowed:coverage(r.dashboard),restored:coverage(restored)};
   const signatures=x=>x.cards.map(v=>v.key+' | '+v.dates.join(',')).sort();
   const same=eq(signatures(before),signatures(restored));
   const office=x=>x.cards.find(c=>/Office BLK D Level 3/i.test(c.label))?.dates??[];
   const officeChanged=office(before).includes(BASE[1])&&office(r.dashboard).includes(narrowed[1])&&office(restored).includes(BASE[1]);
   const detail={before,r,restored,stats,same,officeChanged};
   if(stats.before.matching&&stats.narrowed.matching&&stats.restored.matching&&same&&officeChanged&&eq(restored.range,BASE))
     return verdict('Pass','All capture cards reconciled to the dashboard counts and effective dates; Office BLK D Level 3 changed to 27 Feb 2026 and back to 10 Apr 2026; original card signatures restored without duplicates.',detail);
   return verdict('Review','Range change/restoration captured; check all-card coverage, latest capture, matching dates and restored signatures before assigning a final result.',detail);
 },
 'PR-060':async ev=>{
   await baseline();await page.setViewportSize({width:1440,height:900});ev.push(await shot('desktop-dashboard'));
   await openPicker();ev.push(await shot('desktop-picker'));
   const fields=await visible(input());const controls=[...fields,await one(apply(),'Apply')];
   const geom=await Promise.all(controls.map(async x=>{const b=await x.boundingBox();return{box:b,within:!!b&&b.x>=0&&b.y>=0&&b.x+b.width<=1440&&b.y+b.height<=900};}));
   await closePicker();
   const d=await dashboard();
   return verdict('Review','1440×900 dashboard and picker screenshots captured. Confirm readable unclipped controls and Office BLK D Level 3 cards.',{geometry:geom,dashboard:d});
 },
 'PR-064':async ev=>{
   await baseline();
   const focus=[];
   async function captureFocus(key,phase){
     const item=await page.evaluate(()=>{
       const e=document.activeElement;
       const fields=[...document.querySelectorAll('input[placeholder="Select date"]')].filter(x=>x.getClientRects().length>0);
       return{tag:e?.tagName,role:e?.getAttribute('role'),label:(e?.getAttribute('aria-label')||e?.getAttribute('placeholder')||((e?.matches('button,a,[role],input')&&e?.textContent)||'')).trim().replace(/\s+/g,' ').slice(0,160),
         fieldIndex:fields.indexOf(e),visible:!!e?.getClientRects().length,focusVisible:!!e?.matches(':focus-visible'),
         pickerOpen:fields.length===2};
     });
     focus.push({key,phase,...item});return item;
   }
   async function scan(keys,phase,max){
     for(let i=0;i<max;i++){
       const key=keys(i);await page.keyboard.press(key);await delay(100);
       const item=await captureFocus(key,phase);
       if(item.fieldIndex>=0||/^(Folder|Share|All Sheets|Label|Hide Empty Sheet|Heatmap View|Last 7 Days|Apply)$/i.test(item.label))
         ev.push(await shot('keyboard-'+phase+'-'+(i+1)));
       const hits=new Set(focus.filter(x=>x.fieldIndex>=0).map(x=>x.fieldIndex));
       if(hits.size===2&&i>=4)break;
       // Do not keep tabbing through the whole app after focus exits the date menu.
       if(!item.pickerOpen&&i>=12)break;
     }
   }
   const f=await filterButton();await f.focus();await page.keyboard.press('Enter');
   let opened=await input().first().waitFor({state:'visible',timeout:2500}).then(()=>true).catch(()=>false);
   ev.push(await shot('keyboard-enter-filter'));await captureFocus('Enter','forward');
   if(opened)await scan(()=> 'Tab','forward',30);
   // Exercise reverse navigation explicitly, including focus after the initial tab sequence.
   await page.keyboard.press('Shift+Tab');await delay(100);await captureFocus('Shift+Tab','reverse');
   ev.push(await shot('keyboard-shift-tab'));
   if((await visible(input())).length)await closePicker();
   if((await visible(page.locator(ALL_DATE_PANELS))).length){await page.keyboard.press('Escape');await waitCalendarClosed();}
   // Space is tested only on the safe date filter, never on Share/export actions.
   await (await filterButton()).focus();await page.keyboard.press('Space');
   const spaceOpened=await input().first().waitFor({state:'visible',timeout:2500}).then(()=>true).catch(()=>false);
   ev.push(await shot('keyboard-space-filter'));await captureFocus('Space','reverse');
   if(spaceOpened)await scan(()=> 'Shift+Tab','reverse',25);
   if((await visible(input())).length)await closePicker();
   if((await visible(page.locator(ALL_DATE_PANELS))).length){await page.keyboard.press('Escape');await waitCalendarClosed();}
   const dateFields=[...new Set(focus.filter(x=>x.fieldIndex>=0&&x.visible&&x.focusVisible).map(x=>x.fieldIndex))];
   const main=focus.filter(x=>/^(Folder|Share|All Sheets|Label|Hide Empty Sheet|Heatmap View)$/i.test(x.label)&&x.visible&&x.focusVisible);
   const detail={opened,spaceOpened,dateFields,main,focus};
   log('Keyboard focus coverage',{opened,spaceOpened,dateFields,mainControls:main.map(x=>x.label)});
   // The detailed focus sequence remains subject to review for logical order and trap-free behavior.
   return verdict('Review','Keyboard Enter/Space activation and directional focus traversal recorded; verify date-field reachability, main-control coverage, visible focus, and logical order from detailed evidence.',detail);
 },
 'PR-066':async ev=>{
   await baseline();await openPicker();
   const preset=await visible(page.getByText('Last 7 Days',{exact:true}));
   if(preset.length!==1)return verdict('Blocked','Last 7 Days preset not uniquely visible; no alternative preset guessed.',{matches:preset.length});
   const current=await page.evaluate(()=>{const x=new Date();return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')});
   log('Selecting Last 7 Days once; waiting for auto-apply before considering Apply');
   await preset[0].click();await waitDashboardReady();
   let d=await fullDashboard(),action='auto-apply';
   // A preset can close the popover automatically. Only click Apply when the draft
   // is still visible, enabled, and actually represents the requested preset.
   if(!presetMatches(d.range,current)){
     const draft=await readDateDraft();
     const draftRange=draft.fields.length===2?draft.fields.map(f=>dateInText(f.value)[0]??(/^\d{4}-\d{2}-\d{2}$/.test(f.value)?f.value:null)):null;
     if(draftRange?.every(Boolean)&&presetMatches(draftRange,current)&&draft.applies.length===1&&!draft.applies[0].disabled){
       await delay(300);
       const stable=await readDateDraft();
       const stillSame=stable.fields.length===2&&eq(stable.fields.map(f=>f.value),draft.fields.map(f=>f.value))&&stable.applies.length===1&&!stable.applies[0].disabled;
       if(stillSame){
         try{await applyPicker();action='explicit Apply';}
         catch(e){log('Apply control changed while preset was settling; checking actual active range, no retry.');action='preset transition';await waitDashboardReady();}
         d=await fullDashboard();
       }else{await waitDashboardReady();d=await fullDashboard();action='preset transition';}
     }else action='preset state observed without additional click';
   }
   ev.push(await shot('last-7-days'));
   const days=d.range?(Date.parse(d.range[1])-Date.parse(d.range[0]))/86400000:null;
   if((await visible(input())).length)await closePicker();
   await baseline();const restored=await fullDashboard();ev.push(await shot('baseline-restored'));
   const stats={preset:coverage(d),restored:coverage(restored)};
   const detail={current,days,action,d,restored,stats};
   if(presetMatches(d.range,current)&&stats.preset.matching&&eq(restored.range,BASE)&&stats.restored.matching)
     return verdict('Pass','Last 7 Days applied and effective range agrees with the test date; all matching card dates/counts (or explicit empty state) verified; assignment custom range restored.',detail);
   return verdict('Review','Preset selection and restoration captured; verify interval semantics and complete card coverage before assigning a final result.',detail);
 }

};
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
 let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=require('@playwright/test'));}
 try{
  console.log('\nAirGo QA Batch 1 — '+(loginOnly?'login-only verification':baselineOnly?'baseline-only verification':selected.length+' checks')+'. Evidence: '+out);
  try{browser=await chromium.launch({channel:'chrome',headless:false});}catch(e){log('Installed Chrome launch unavailable; trying Playwright Chromium.');browser=await chromium.launch({headless:false});}
  context=await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true});
  context.setDefaultTimeout(8000);
  page=await context.newPage();await page.goto(AIRGO_URL,{waitUntil:'domcontentloaded',timeout:45000});
  if(loginOnly){
    await autoLogin();
    log('PASS: Automatic sign-in and project dashboard verified. No date controls or Progress Reporting test cases executed.');
    return;
  }
  let initial;
  if(process.argv.includes('--manual-login'))initial=await manualSetup();
  else {
    try{
      await autoLogin();
      setup.status='In Progress';
      await waitDashboardReady();
      setup.evidence.push(await shot('authenticated-dashboard'));
      initial=process.argv.includes('--manual-baseline')?await manualSetup():await baseline();
      if(!eq(initial.range,BASE))throw new SetupError('Could not establish assignment range.');
    }catch(e){
      if(process.argv.includes('--no-manual-fallback'))throw e;
      log('Automatic login/dashboard setup needs manual fallback: '+clean(e instanceof SetupError?e.message:'Unexpected setup error (details omitted to protect credentials).'));
      initial=await manualSetup();
    }
  }
  setup.status='Pass';setup.observation='Assignment range confirmed.';setup.evidence.push(await shot('baseline-confirmed'));
  log('Baseline confirmed',initial);
  if(baselineOnly){save();return;}
  await context.tracing.start({screenshots:true,snapshots:true,sources:false});trace=true;
  let stopReason=null;
  for(const id of selected){
    caseID=id;shotSeq=0;let evidence=[],r;
    log('Starting '+DESC[id]);
    try{await baseline();evidence.push(await shot('before'));r=await tests[id](evidence);}
    catch(e){
      stopReason=clean(e.message.split('\n')[0]);
      r=verdict('Blocked','Automation/precondition could not be confirmed: '+stopReason);
      evidence.push(await shot('blocked'));
      log('Stopping immediately without further picker actions.');
    }
    if(r.halt)stopReason='Picker closed unexpectedly during the selected scenario; review evidence before retrying.';
    // Restore only after an orderly test. A failed action must not trigger more clicks.
    if(!stopReason){
      try{await baseline();evidence.push(await shot('baseline-restored'));}
      catch(e){stopReason='Baseline restoration failed: '+clean(e.message.split('\n')[0]);log(stopReason);evidence.push(await shot('restore-blocked'));}
    }
    results.push({id,description:DESC[id],...r,time:new Date().toISOString(),evidence:evidence.filter(Boolean)});
    log(r.status+': '+r.observation);save();
    if(stopReason){
      if(process.argv.includes('--continue-on-blocked')&&id!==selected[selected.length-1]){
        // Never rerun the failed action. One fresh dashboard load protects subsequent independent tests.
        log('Attempting one dashboard reload for the next independent test case.');
        try{
          await page.reload({waitUntil:'domcontentloaded',timeout:45000});
          await waitDashboardReady();
          const recovered=await baseline();
          if(!eq(recovered.range,BASE))throw new SetupError('Baseline recovery could not be confirmed.');
          const evidence=await shot('recovered-baseline');
          results[results.length-1].recovery={status:'Pass',observation:'Independent next-case baseline recovered after one reload.',evidence:evidence?[evidence]:[]};
          log('Fresh baseline recovered; continuing to next test without retrying the prior action.');
          stopReason=null;save();continue;
        }catch(e){
          stopReason='Recovery failed: '+clean(e.message.split('\n')[0]);
          results[results.length-1].recovery={status:'Blocked',observation:stopReason};
          log(stopReason);save();
        }
      }
      log('Batch halted; remaining tests will not run.');break;
    }
  }
  if(stopReason)for(const id of selected.filter(x=>!results.some(r=>r.id===x)))results.push({id,description:DESC[id],status:'Not Run',observation:'Not attempted because the runner stopped at a prior action: '+stopReason,detail:{},evidence:[],time:new Date().toISOString()});
 }catch(e){
  log('Setup/runner issue: '+clean(e.message.split('\n')[0]));
  if(!loginOnly&&setup.status!=='Pass'){
    setup.status='Blocked';setup.observation=clean(e.message.split('\n')[0]);
    // Only screenshot after verified login, not during credential entry.
    if(authentication.status==='Pass'&&page&&!page.isClosed())setup.evidence.push(await shot('setup-blocked'));
    process.exitCode=1;
  }
  if(loginOnly){
    if(authentication.status==='Not Run')authentication={status:'Blocked',observation:'Browser or sign-in setup could not start.'};
    process.exitCode=1;
  }
  for(const id of selected.filter(x=>!results.some(r=>r.id===x)))results.push({id,description:DESC[id],status:'Not Run',observation:'Setup/runner issue; live scenario not executed: '+clean(e.message.split('\n')[0]),detail:{},evidence:[],time:new Date().toISOString()});
 }finally{
  if(trace)await context.tracing.stop({path:path.join(out,'trace.zip')}).catch(e=>log('Trace could not be exported: '+clean(e.message)));
  setup.evidence=setup.evidence.filter(Boolean);save();await browser?.close().catch(()=>{});rl?.close();
  const counts=Object.fromEntries(['Pass','Fail','Review','Blocked','Not Run'].map(s=>[s,results.filter(r=>r.status===s).length]));
  if(loginOnly)console.log('\nLogin-only result: '+authentication.status+'\nEvidence folder: '+out+'\nShare execution-results.json (review first). No case results, screenshots or trace were generated.');
  else if(baselineOnly)console.log('\nBaseline-only result: '+setup.status+'\nEvidence folder: '+out+'\nShare execution-results.json and setup screenshots (review first). No test cases executed.');
  else console.log('\nCompleted batch runner: '+JSON.stringify(counts)+'\nEvidence folder: '+out+'\nShare execution-results.json and execution-results.csv, along with relevant screenshots (review first). Review/Blocked do NOT indicate application test failures.');
 }
}
run().catch(e=>{console.error(clean(e.message));process.exitCode=1;});
