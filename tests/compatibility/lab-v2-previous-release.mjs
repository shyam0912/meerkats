// Real previous client, same browser profile/origin. No deployment or database access.
// Run after other browser suites: node tests/compatibility/lab-previous-release.mjs
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, createWriteStream, readFileSync, existsSync }  from 'node:fs';
import { resolve, join } from 'node:path';
import { createServer, request } from 'node:http';
import { chromium, expect } from '@playwright/test';

const baseline = 'a841c2a6d19f87f6fe1436e0c26b6f9f458bbf28';
const root = process.cwd();
const oldDist = process.env.LAB_PREVIOUS_DIST;
if (!oldDist || !existsSync(join(oldDist, 'index.html'))) throw new Error('Set LAB_PREVIOUS_DIST to the verified f63d70a82ab2 artifact');
const output = resolve('test-results', 'lab-v2-compatibility-' + Date.now());
const oldRoot = join(output, 'previous-client'); mkdirSync(oldRoot, { recursive: true });
const archive = join(output, 'previous.tar');
execFileSync('git', ['archive', baseline, '-o', archive]); execFileSync('tar', ['-xf', archive, '-C', oldRoot]);
const processes = [];
let browser, proxy;
async function waitFor(url) {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('Server did not start: ' + url);
}
function vite(cwd, port) {
  const log = createWriteStream(join(output, port + '.log'));
  const child = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd, env: { ...process.env, VITE_API_ENABLED: 'false' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log); child.stderr.pipe(log); processes.push(child);
}
try {
  vite(root, 5186); vite(oldRoot, 5187); await Promise.all([waitFor('http://127.0.0.1:5186'), waitFor('http://127.0.0.1:5187')]);
  let target = 5186;
  proxy = createServer((req, res) => {
    if (target === 0) {
      const pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
      const candidate = resolve(oldDist, '.' + pathname);
      const file = candidate.startsWith(resolve(oldDist) + '/') || candidate.startsWith(resolve(oldDist) + '\\') ? candidate : join(oldDist, 'index.html');
      const asset = /\.(js|css|ttf|svg|txt)$/.test(file) && existsSync(file) ? file : join(oldDist, 'index.html');
      const ext = asset.split('.').pop(), type = { js:'text/javascript', css:'text/css', ttf:'font/ttf', svg:'image/svg+xml', txt:'text/plain' }[ext] || 'text/html';
      res.writeHead(200, {'Content-Type': type, 'Cache-Control':'no-store'}); res.end(readFileSync(asset)); return;
    }
    const forward = request({ hostname: '127.0.0.1', port: target, path: req.url, method: req.method,
      headers: { ...req.headers, host: '127.0.0.1:' + target } }, reply => { res.writeHead(reply.statusCode, reply.headers); reply.pipe(res); });
    forward.on('error', () => { res.writeHead(502); res.end(); }); req.pipe(forward);
  });
  await new Promise(resolve => proxy.listen(5188, '127.0.0.1', resolve));
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const context = await browser.newContext(); await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage(); await page.goto('http://127.0.0.1:5188/catalog');
  const versions = async () => page.evaluate(async () => { const path='/contracts/catalog-content.ts'; return (await import(path)).bundledVersions; });
  const currentVersions = await versions();
  const legacy = () => page.evaluate(async () => { const paths=['/contracts/lab.ts','/contracts/lab-content.ts'];const [model,content]=await Promise.all(paths.map(p=>import(p)));return {version:content.waterLabVersion,definitions:model.equipmentDefinitionIds.map(id=>model.equipmentDefinitions[id])}; });
  const originalDefinitions = await legacy();
  const original = await page.evaluate(async () => {
    const paths = ['/src/persistence/database.ts', '/src/persistence/serialization.ts', '/src/drawing/session.ts', '/contracts/lab-workbench-content.ts', '/src/labs/launch.ts'];
    const [repository, serialization, sessions, content, model] = await Promise.all(paths.map(path => import(path)));
    const launch = model.prepareLabLaunch(content.workbenchVersion), identity = launch.identity;
    const p = content.WORKBENCH;
    const session = sessions.createLessonSession({ sessionId: identity.id, classId: null, subjectId: null }, content.workbenchVersion);
    const record = repository.newRecord(serialization.serializeSession(session, identity, null));
    record.snapshot.lesson.progress.states[p.activity].apparatus = [{ id: crypto.randomUUID(), definitionId:'water-bottle-250-v2',position:{x:300,y:300},orientation:35,cap:'open',contents:{material:'water',volumeUl:123456} }];
    record.snapshot.lesson.progress.states[p.activity].ledger = {material:'water',inputUl:123456,wasteUl:0};
    record.progressSync = { serverRevision:0,acknowledgedLocalRevision:-1,pending:{ mutationId:crypto.randomUUID(),baseServerRevision:0,progress:structuredClone(record.snapshot.lesson.progress) } };
    record.sync[record.snapshot.whiteboard.id] = { serverRevision:0, acknowledgedLocalRevision:-1, pending: { mutationId:crypto.randomUUID(), baseServerRevision:0, document:structuredClone(record.snapshot.whiteboard) } };
    // New local work must not rewrite the progress payload already queued for retry.
    record.snapshot.lesson.progress.localRevision = 1;
    record.snapshot.lesson.progress.states[p.activity].language = 'ml';
    return new repository.SessionRepository().save(record);
  });
  const id = original.snapshot.identity.id, sessionURL = 'http://127.0.0.1:5188/workspace?session='+id;
  async function raw() { return page.evaluate(async id => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('meerkats-teaching-v1', 3); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    return new Promise(resolve => { const tx = db.transaction('sessions'); const r = tx.objectStore('sessions').get(id); tx.oncomplete = () => { db.close(); resolve(r.result); }; });
  }, id); }
  writeFileSync(join(output, 'before.json'), JSON.stringify(original, null, 2));
  target = 0; await page.goto(sessionURL);
  await expect(page.getByRole('heading', { name: 'Session recovery needs attention' })).toBeVisible();
  expect(await raw()).toEqual(original);
  await page.screenshot({ path: join(output, 'compiled-old-safe-rejection.png') });
  target = 5187; await page.goto(sessionURL);
  await expect(page.getByRole('heading', { name: 'Session recovery needs attention' })).toBeVisible();
  expect(await raw()).toEqual(original);
  const previousVersions = await versions();
  expect(await legacy()).toEqual(originalDefinitions);
  expect(currentVersions).toEqual(previousVersions);
  expect(currentVersions.some(v => v.id === original.snapshot.lesson.version.id)).toBe(false);
  await page.screenshot({ path: join(output, 'old-client-safe-rejection.png') });
  // Exercise the actual OLD save() guard with a valid old-format candidate at the same key.
  const result = await page.evaluate(async ({ id, generation }) => {
    const paths = ['/src/persistence/database.ts', '/src/persistence/serialization.ts', '/src/drawing/session.ts', '/contracts/physics.ts'];
    const [repository, serialization, sessions, physics] = await Promise.all(paths.map(path => import(path)));
    const context = { classId: '50000000-0000-4000-8000-000000000002', subjectId: physics.PHYSICS.subject, classLabel: 'Standard X', subjectLabel: 'Physics' };
    const identity = { id, context, lessonVersionId: physics.PHYSICS.version };
    const session = sessions.createLessonSession({ sessionId: id, classId: context.classId, subjectId: context.subjectId }, physics.physicsVersion);
    const candidate = repository.newRecord(serialization.serializeSession(session, identity, null)); candidate.generation = generation;
    const repo = new repository.SessionRepository(); let rejection = '';
    try { await repo.save(candidate); } catch (error) { rejection = error.constructor.name; }
    const recent = await repo.recentBoards(); return { rejection, unavailable: recent.unavailable };
  }, { id, generation: original.generation });
  expect(result.rejection).toBe('LocalConflict'); expect(result.unavailable).toBeGreaterThanOrEqual(1); expect(await raw()).toEqual(original);
  writeFileSync(join(output, 'after-old-client.json'), JSON.stringify(await raw(), null, 2));
  target = 5186; await page.goto('http://127.0.0.1:5188/');
  const recovered = await page.evaluate(async id => { const path='/src/persistence/database.ts'; const repo=await import(path);return new repo.SessionRepository().load(id); },id);
  expect(recovered).toEqual(original);
  expect(recovered.snapshot.lesson).toEqual(original.snapshot.lesson);
  expect(recovered.progressSync.pending).toEqual(original.progressSync.pending);
  expect(recovered.snapshot.whiteboard).toEqual(original.snapshot.whiteboard); expect(recovered.snapshot.annotations).toEqual(original.snapshot.annotations);
  await page.screenshot({ path: join(output, 'new-client-recovered.png') });
  await context.tracing.stop({ path: join(output, 'compatibility-trace.zip') });
  const report = { baseline, pass: true, assertions: ['compiled deployed client safe rejection', 'old source client safe rejection', 'raw record unchanged', 'old save overwrite rejected', 'old recent list non-destructive', 'new recovery exact', 'pending progress and document mutations exact', 'existing lesson versions equal to baseline', 'all original v1 definitions and pinned configuration exactly unchanged' ], output };
  writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  await browser?.close(); if (proxy) await new Promise(resolve => proxy.close(resolve));
  for (const child of processes) child.kill();
}
