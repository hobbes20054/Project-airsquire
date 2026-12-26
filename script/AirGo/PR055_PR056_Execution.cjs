'use strict';

/* AirGo Progress Reporting: PR-055 / PR-056
 * Run in your existing Windows Playwright project: node PR055_PR056_Execution.cjs
 * Requires Node.js and Playwright (or @playwright/test). No credentials in this file.
 * The user logs in and prepares a uniquely named collection with TWO comparisons.
 * Browser-context offline mode is scoped to this test only; Wi-Fi is NOT changed.
 * No results are uploaded automatically. Review screenshots before sharing.
 */
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const assert = require('node:assert/strict');

const URL = 'https://airgo.airsquire.ai/';
const OFFLINE_MS = 10_000;
const PENDING_WINDOW_MS = 10_000;
const RECOVERY_WINDOW_MS = 30_000;
const ROW_SELECTOR = 'tr,[role="row"],.ant-table-row,.ant-list-item,[role="listitem"]';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const redact = value => String(value ?? '').replace(/[\w.+%-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[email redacted]');
const now = () => new Date().toISOString();

// Classify only report-specific evidence. An initiation dialog alone is not proof.
function classify(row) {
  const t = row.text;
  const pending = /\b(pending|generating|processing|in[ -]progress|queued|building)\b/i.test(t);
  const failed = /\b(failed|failure|error|cancelled|canceled)\b/i.test(t);
  const complete = /\b(completed|complete|generated|successful|success|ready)\b/i.test(t);
  if (failed && (pending || complete || row.downloadReady)) return 'ambiguous';
  if (pending && (complete || row.downloadReady)) return 'ambiguous';
  if (failed) return 'failed';
  if (pending) return 'pending';
  if (complete || row.downloadReady) return 'completed';
  return 'unknown';
}

function verdicts({ interrupted, offlineFeedback, original, pdf, content, duplicates, retry }) {
  if (!interrupted) return { pr055: 'Blocked', pr056: 'Blocked' };
  const pdfBad = pdf === false || content === 'no';
  const pdfGood = pdf === true && content === 'yes';
  let pr055 = 'Blocked', pr056 = 'Blocked';
  if (original === 'failed' || offlineFeedback === 'no' || duplicates === true ||
      (original === 'completed' && pdfBad)) pr055 = 'Fail';
  else if (original === 'completed' && offlineFeedback === 'yes' && pdfGood && duplicates === false) pr055 = 'Pass';
  if (duplicates === true || pdfBad || (original === 'failed' && retry === 'failed')) pr056 = 'Fail';
  else if ((original === 'completed' || retry === 'completed') && pdfGood && duplicates === false) pr056 = 'Pass';
  return { pr055, pr056 };
}

function selfTest() {
  for (const [row, expected] of [
    [{text:'Report Pending',downloadReady:false},'pending'],
    [{text:'Generating',downloadReady:false},'pending'],
    [{text:'Processing',downloadReady:true},'ambiguous'],
    [{text:'Completed',downloadReady:true},'completed'],
    [{text:'Report Failed',downloadReady:false},'failed'],
    [{text:'Report Generation Initiated',downloadReady:false},'unknown'],
    [{text:'Unknown',downloadReady:false},'unknown'],
  ]) assert.equal(classify(row), expected);
  const base = {interrupted:true,offlineFeedback:'yes',original:'completed',pdf:true,content:'yes',duplicates:false,retry:'not attempted'};
  assert.deepEqual(verdicts(base),{pr055:'Pass',pr056:'Pass'});
  assert.deepEqual(verdicts({...base,interrupted:false}),{pr055:'Blocked',pr056:'Blocked'});
  assert.deepEqual(verdicts({...base,original:'failed',retry:'completed'}),{pr055:'Fail',pr056:'Pass'});
  assert.deepEqual(verdicts({...base,offlineFeedback:'unknown'}),{pr055:'Blocked',pr056:'Pass'});
  assert.deepEqual(verdicts({...base,duplicates:true}),{pr055:'Fail',pr056:'Fail'});
  assert.deepEqual(verdicts({...base,content:'no'}),{pr055:'Fail',pr056:'Fail'});
  console.log('Self-test passed: status recognition and verdict rules. This is NOT an AirGo live run.');
}

async function main() {
  if (process.argv.includes('--self-test')) return selfTest();
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch { ({ chromium } = require('@playwright/test')); }
  const rl = readline.createInterface({input:process.stdin,output:process.stdout});
  const stamp = now().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
  const name = `PR055-${stamp.slice(2,8)}-${stamp.slice(9,15)}`;
  const out = path.resolve(process.cwd(), `airgo-evidence-${stamp}`);
  fs.mkdirSync(out,{recursive:true});
  const facts = {
    runStartedUtc: now(), collection: name, testScope: 'PR-055 and PR-056',
    accepted: false, pendingObserved: null, offlineApplied: null, offlineRestored: null,
    interrupted: false, offlineFeedback: 'unknown', original: 'unknown',
    retry: 'not attempted', pdf: null, content: 'unknown', duplicates: null,
    events: [], screenshots: [], notes: []
  };
  let browser, context, page, historyURL;
  let offline = false;
  const log = (message, detail) => {
    const event={atUtc:now(),message:redact(message)};
    if (detail !== undefined) event.detail = typeof detail === 'string' ? redact(detail) : detail;
    facts.events.push(event);
    console.log(`${event.atUtc} | ${event.message}${detail === undefined ? '' : ' | '+JSON.stringify(event.detail)}`);
  };
  const ask = async question => (await rl.question(`\n${question}\n> `)).trim();
  const yn = async question => {
    const answer=(await ask(`${question} (yes/no/unknown)`)).toLowerCase();
    return ['yes','no'].includes(answer) ? answer : 'unknown';
  };
  const shot = async filename => {
    if (!page || page.isClosed()) return;
    try { await page.screenshot({path:path.join(out,filename),timeout:3000}); facts.screenshots.push(filename); }
    catch (e) { log(`Screenshot unavailable: ${filename}`,redact(e.message.split('\n')[0])); }
  };
  const note = message => { facts.notes.push(redact(message)); log(message); };
  const trackPage = p => {
    p.on('requestfailed', request => {
      if (offline) log('Request failed while offline', request.failure()?.errorText || 'unknown network error');
    });
  };

  async function scan() {
    if (page.isClosed()) throw new Error('The test browser was closed.');
    // Capture only semantic report rows matching the unique test collection.
    // The leaf-most match avoids counting a nested list container twice.
    const raw = await page.evaluate(({selector,collection}) => {
      const visible = el => !!(el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
      const all = Array.from(document.querySelectorAll(selector)).filter(el => visible(el) && el.innerText?.includes(collection));
      const candidates = all.filter(el => !all.some(other => el !== other && el.contains(other)));
      const normalize = value => (value || '').trim();
      return candidates.map(el => {
        const controls = Array.from(el.querySelectorAll('button,a,[role="button"],span,div')).filter(e => visible(e) && normalize(e.innerText) === 'Download');
        const downloadReady = controls.some(e => !e.closest('[disabled], [aria-disabled="true"], .ant-btn-disabled, .ant-dropdown-disabled') && getComputedStyle(e).pointerEvents !== 'none');
        return {text:normalize(el.innerText).slice(0,1500), downloadReady};
      });
    }, {selector:ROW_SELECTOR,collection:name});
    return raw.map((row,index)=>({...row,index,status:classify(row),text:redact(row.text)}));
  }
  async function poll(predicate, maxMs, intervalMs=80) {
    const until=Date.now()+maxMs;
    let rows=[];
    while (Date.now()<until) {
      try { rows=await scan(); if (predicate(rows)) return {rows,matched:true}; }
      catch(e) { if (page.isClosed()) throw e; }
      await sleep(intervalMs);
    }
    return {rows,matched:false};
  }
  const snapshot = (message,rows) => log(message,rows.map(({text,status,downloadReady})=>({text,status,downloadReady})));

  async function submitReport() {
    // These locators come from the user's Playwright recording.
    // If you already opened the Generate Report dialog, the first two steps are skipped.
    const submit = page.getByRole('button',{name:'Generate & Send to Email',exact:true});
    if (!(await submit.isVisible())) {
      await page.getByRole('button',{name:/^(?:down\s+)?Export$/i}).click({timeout:10_000});
      await page.getByRole('menuitem',{name:'Generate Report',exact:true}).click({timeout:10_000});
    }
    await submit.click({timeout:10_000});
    const submittedAt=now();
    log('Generate & Send to Email clicked',submittedAt);
    await page.getByText('Report Generation Initiated',{exact:true}).waitFor({state:'visible',timeout:15_000});
    facts.accepted=true;
    log('Report Generation Initiated visible');
    await page.getByRole('button',{name:'View All Reports',exact:true}).click({timeout:10_000});
    historyURL=page.url();
  }

  async function recoverRows(expectedCount) {
    // The report history may be a modal rather than a separate route. Restore its
    // UI manually if reloading returns to a different screen; do not resubmit.
    let result=await poll(r=>r.length>=expectedCount,5_000,250);
    if (!result.matched) {
      await ask(`Open All Reports in the TEST Chrome window (do not generate another report), find ${name}, then press Enter here.`);
    }
    result=await poll(r=>r.length>=expectedCount && !r.some(x=>x.status==='pending'),RECOVERY_WINDOW_MS,400);
    if (!result.matched) {
      await ask('If necessary, wait for generation to finish and refresh All Reports while online. Do not generate a new report. Press Enter to inspect again.');
      result=await poll(r=>r.length>=expectedCount,5_000,250);
    }
    return result.rows;
  }

  async function getPDF(rows) {
    const ready=rows.filter(r=>r.status==='completed' && r.downloadReady);
    if (ready.length!==1) { note('No uniquely identifiable completed report with an enabled Download control.'); return; }
    const file=path.join(out,'report-under-test.pdf');
    let localPath=file;
    try {
      // Identify the completed row, never blindly click the first Download on the page.
      const candidates=page.locator(ROW_SELECTOR).filter({hasText:name});
      let targets=[];
      for (const row of await candidates.all()) {
        if (!(await row.isVisible())) continue;
        const download=row.getByText('Download',{exact:true});
        if (await download.count()===1 && await download.isVisible() && await download.isEnabled()) targets.push(download);
      }
      if (targets.length!==1) throw new Error('Download locator is not unique; user verification is required.');
      const [d]=await Promise.all([
        page.waitForEvent('download',{timeout:15_000}),
        targets[0].click({timeout:5_000})
      ]);
      await d.saveAs(file);
      log('Original/recovery report downloaded to evidence folder');
    } catch(e) {
      log('Automatic download not confirmed',e.message.split('\n')[0]);
      const p=await ask('Download the correct completed report from its matching row if necessary. Paste the full path of that downloaded PDF (or press Enter if unavailable).');
      if (!p) return;
      localPath=p.replace(/^"(.*)"$/,'$1');
    }
    try {
      const bytes=fs.readFileSync(localPath);
      facts.pdf=bytes.subarray(0,5).toString()==='%PDF-' && bytes.subarray(Math.max(0,bytes.length-4096)).includes(Buffer.from('%%EOF'));
      if (localPath!==file && facts.pdf) fs.copyFileSync(localPath,file);
      log('PDF signature and EOF check',{valid:facts.pdf,bytes:bytes.length});
    } catch { note('Could not read the downloaded PDF.'); return; }
    if (facts.pdf) {
      console.log(`\nOpen the PDF locally: ${file}`);
      facts.content=await yn('Does the PDF open normally AND contain both correct saved comparisons, including the matching images/dates, with no mixed collection content?');
      const observation=await ask('Optional: describe what you verified in the PDF (no credentials or sensitive details).');
      if (observation) facts.notes.push(redact(observation));
    }
  }

  try {
    console.log(`\nAirGo PR-055 / PR-056\nEvidence directory: ${out}\nTest collection: ${name}`);
    try { browser=await chromium.launch({channel:'chrome',headless:false}); }
    catch { browser=await chromium.launch({headless:false}); }
    context=await browser.newContext({viewport:null,acceptDownloads:true});
    context.on('page',trackPage);
    page=await context.newPage();
    await page.goto(URL,{waitUntil:'domcontentloaded',timeout:30_000});
    console.log('\nSETUP in the new test Chrome window:');
    console.log(`1. Log in with the authorized assignment account.\n2. Create a NEW collection named exactly ${name}, with TWO saved comparisons.\n3. Open that collection (or its Generate Report dialog), but DO NOT generate the report yet.\n4. Check no report already exists for this unique collection.\n5. The next step generates one report and sends an email to the account configured by AirGo.`);
    if (await yn('Is setup complete, and do you authorize this single initial test report submission?')!=='yes') {
      note('Tester did not confirm setup. No report was submitted.'); return;
    }
    await submitReport();
    facts.accepted=true;
    // Important: act only on a UI-confirmed, uniquely matched in-progress job.
    const first=await poll(rows=>rows.length===1 && ['pending','completed','failed','ambiguous'].includes(rows[0].status),PENDING_WINDOW_MS,40);
    if (!(first.matched && first.rows[0].status==='pending')) {
      if (first.rows.length===1) facts.original=first.rows[0].status;
      snapshot('No confirmed pending report; no disconnection performed',first.rows);
      await shot('01-pending-not-observed.png');
      note('PR-055 blocked: the original job was not observed in a confirmed pending/generating state before it became ready, or the report row/status could not be identified. PR-056 depends on PR-055.');
      return;
    }
    const observed=Date.now();
    facts.pendingObserved={atUtc:now(),row:first.rows[0]};
    await context.setOffline(true);
    offline=true;
    const offlineStart=Date.now();
    facts.offlineApplied={atUtc:now(),msAfterPendingObservation:offlineStart-observed};
    snapshot('Original report pending immediately before disconnection',first.rows);
    log('Browser context set offline',facts.offlineApplied);
    facts.interrupted=(await page.evaluate(()=>navigator.onLine))===false;
    if (!facts.interrupted) { note('Browser did not report navigator.onLine=false; interruption not verified.'); return; }
    await shot('01-offline-after-pending.png');
    try {
      const refresh=page.getByRole('button',{name:/^refresh$/i});
      if (await refresh.count()===1 && await refresh.isEnabled()) {
        await refresh.click({timeout:3_000}); log('Clicked in-app Refresh while offline');
      } else {
        // Observable browser-level network failure is valid evidence for the reload attempt.
        await page.reload({waitUntil:'domcontentloaded',timeout:4_000}); log('Reload returned while offline (possibly cached)');
      }
    } catch(e) { log('Offline status refresh/reload did not complete',e.message.split('\n')[0]); }
    await shot('02-offline-refresh-feedback.png');
    const offlineObservation=await page.locator('body').innerText({timeout:1_000}).catch(()=> '');
    log('Offline visible text excerpt',redact(offlineObservation.slice(0,1200)));
    await sleep(Math.max(0,OFFLINE_MS-(Date.now()-offlineStart)));
    await context.setOffline(false); offline=false;
    facts.offlineRestored={atUtc:now(),offlineMs:Date.now()-offlineStart};
    log('Browser context restored online',facts.offlineRestored);
    if (!(await page.evaluate(()=>navigator.onLine).catch(()=>false))) {
      note('Browser online state not confirmed after network restoration.'); return;
    }
    try { await page.goto(historyURL || URL,{waitUntil:'domcontentloaded',timeout:12_000}); }
    catch(e) { log('Online history reload needs manual navigation',e.message.split('\n')[0]); }
    let rows=await recoverRows(1);
    snapshot('Report records after reconnection',rows);
    await shot('03-reconnected-original-report.png');
    facts.offlineFeedback=await yn('Review 02-offline-refresh-feedback.png and the terminal log. Did the offline refresh show appropriate connection/pending feedback, without false report success/failure?');

    if (rows.length!==1) {
      facts.duplicates=rows.length>1 ? true : null;
      note(rows.length>1?'Multiple records exist before any retry for this unique collection.':'Original report could not be uniquely found after reconnection.');
      return;
    }
    facts.original=rows[0].status;
    facts.duplicates=false;
    if (facts.original==='failed') {
      // An explicitly failed original job is eligible for ONE recovery retry.
      if (await yn('Original report explicitly failed. Do you authorize exactly ONE retry of the same collection?')!=='yes') {
        note('Recovery retry not authorized or not performed.'); return;
      }
      console.log(`Return to collection ${name} or its Generate Report dialog. Do not submit manually.`);
      await ask('Press Enter when the same collection is open and ready.');
      await submitReport();
      rows=await recoverRows(2);
      snapshot('Report records after one retry',rows);
      await shot('04-retry-report-history.png');
      const failed=rows.filter(r=>r.status==='failed').length;
      const completed=rows.filter(r=>r.status==='completed').length;
      if (rows.length>2) facts.duplicates=true;
      else if (rows.length===2 && failed===1 && completed===1) { facts.duplicates=false; facts.retry='completed'; }
      else if (rows.length===2 && failed===2) facts.retry='failed';
      else { facts.duplicates=null; facts.retry='unknown'; note('Retry outcome or report identity could not be established.'); }
      if (facts.retry==='completed') await getPDF(rows);
    } else if (facts.original==='completed') {
      await getPDF(rows);
    } else {
      note('The job remained pending or its final status could not be determined; no assumption that generation failed.');
    }
    // Check report count again after PDF download; any unexpected record is evidence.
    if (!page.isClosed() && (facts.original==='completed' || facts.retry==='completed')) {
      const finalRows=await scan().catch(()=>[]);
      snapshot('Final report records',finalRows);
      if (finalRows.length>(facts.retry==='completed'?2:1)) facts.duplicates=true;
      else if (finalRows.length!==(facts.retry==='completed'?2:1)) facts.duplicates=null;
    }
  } catch(e) {
    log('Execution interrupted by script/environment issue',e.message.split('\n')[0]);
    facts.notes.push('Script/environment issue: '+redact(e.message.split('\n')[0])+'. Do not infer a product defect from a locator or environment error.');
    await shot('99-script-environment-issue.png');
  } finally {
    if (context && offline) {
      await context.setOffline(false).catch(()=>{});
      offline=false;
      log('Browser context restored online in cleanup');
    }
    const result=verdicts(facts);
    facts.results=result;
    facts.runEndedUtc=now();
    const summary=[
      'AIRGO PROGRESS REPORTING - PR-055 / PR-056 EXECUTION',
      `Run started (UTC): ${facts.runStartedUtc}`,
      `Collection: ${facts.collection}`,
      `PR-055: ${result.pr055}`,
      `PR-056: ${result.pr056}`,
      `Report accepted: ${facts.accepted}`,
      `Pending state observed: ${facts.pendingObserved?JSON.stringify(facts.pendingObserved):'no'}`,
      `Offline applied: ${facts.offlineApplied?JSON.stringify(facts.offlineApplied):'not verified'}`,
      `Offline interruption verified: ${facts.interrupted}`,
      `Online restored: ${facts.offlineRestored?JSON.stringify(facts.offlineRestored):'not applicable / not verified'}`,
      `Offline refresh feedback appropriate: ${facts.offlineFeedback} (tester observation)`,
      `Original report state: ${facts.original}`,
      `Retry: ${facts.retry}`,
      `PDF basic file check: ${facts.pdf===null?'not verified':facts.pdf?'valid signature/EOF':'invalid signature/EOF'}`,
      `Both saved comparisons verified in PDF: ${facts.content} (tester observation)`,
      `Unexpected duplicate records: ${facts.duplicates===null?'not verified':facts.duplicates?'yes':'no'}`,
      '', 'NOTES:', ...facts.notes.map(n=>'- '+n), '',
      'TIMELINE:', ...facts.events.map(e=>`${e.atUtc} | ${e.message}${e.detail===undefined?'':' | '+JSON.stringify(e.detail)}`),
      '', 'SCREENSHOTS:', ...facts.screenshots, '',
      'Results are based on UI observations and tester PDF/feedback checks. Browser-side offline mode does not slow the backend, and a visible pending state cannot prove backend timing independently.'
    ].join('\n');
    fs.writeFileSync(path.join(out,'execution-summary.txt'),summary+'\n');
    fs.writeFileSync(path.join(out,'execution-evidence.json'),JSON.stringify(facts,null,2)+'\n');
    console.log(`\nPR-055: ${result.pr055}\nPR-056: ${result.pr056}\nEvidence saved to: ${out}`);
    console.log('Upload execution-summary.txt and relevant reviewed screenshot(s) here. Do not upload credentials; only share the PDF if authorized.');
    await rl.question('\nPress Enter to close the test browser. ').catch(()=>{});
    await browser?.close().catch(()=>{});
    rl.close();
  }
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});
