import { expect, test } from '@playwright/test';
import { collectLab,labSaved,launchLab,savedLab } from '../helpers/laboratory';

test('v2 workbench commits and recovers without API traffic even in an API-enabled application',async({page})=>{
  const requests:string[]=[];page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))requests.push(r.url());});
  await launchLab(page);await collectLab(page,'Water bottle',450,350);await page.getByRole('button',{name:'Open cap',exact:true}).click();await labSaved(page);
  const before=await savedLab(page);await page.reload();await labSaved(page);expect((await savedLab(page)).state).toEqual(before.state);
  expect(requests).toEqual([]);
});

test('API-enabled application recovers a local lab without sending any session or progress requests', async ({ page }) => {
  await page.goto('/');
  const seeded = await page.evaluate(async () => {
    const paths = ['/src/labs/launch.ts', '/contracts/lab-content.ts', '/src/drawing/session.ts',
      '/src/persistence/serialization.ts', '/src/persistence/database.ts'];
    const [launch, content, drawing, serialization, storage] = await Promise.all(paths.map(p => import(/* @vite-ignore */ p)));
    const start = launch.prepareLabLaunch(content.waterLabVersion);
    const session = drawing.createLessonSession({ sessionId: start.identity.id, classId: null, subjectId: null }, start.version);
    const record = storage.newRecord(serialization.serializeSession(session, start.identity, null));
    record.progressSync = { serverRevision: 0, acknowledgedLocalRevision: -1, pending: {
      mutationId: crypto.randomUUID(), baseServerRevision: 0, progress: structuredClone(record.snapshot.lesson.progress) } };
    record.sync[record.snapshot.whiteboard.id] = { serverRevision: 0, acknowledgedLocalRevision: -1, pending: {
      mutationId: crypto.randomUUID(), baseServerRevision: 0, document: structuredClone(record.snapshot.whiteboard) } };
    await new storage.SessionRepository().save(record);
    return { url: start.url, sync: record.sync, progressSync: record.progressSync };
  });
  const requests: string[] = []; page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/')) requests.push(r.url()); });
  await page.goto(seeded.url);
  await expect(page.getByRole('status').filter({ hasText: /^Saved on this device$/ })).toBeVisible();
  // Legacy geometry stays unchanged; exercise its existing independent board.
  await page.getByRole('button', { name: 'Whiteboard', exact: true }).click();
  await page.getByRole('region', { name: 'Whiteboard drawing surface' }).click();
  await expect(page.getByRole('status').filter({ hasText: /^Saved on this device$/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Whiteboard drawing surface' })).toHaveAttribute('data-ink-count', '1');
  await expect(page.getByRole('status').filter({ hasText: /^Saved on this device$/ })).toBeVisible();
  const record = await page.evaluate(async () => {
    const path = '/src/persistence/database.ts'; const storage = await import(/* @vite-ignore */ path);
    return new storage.SessionRepository().load(new URL(location.href).searchParams.get('session'));
  });
  expect(record.sync).toEqual(seeded.sync); expect(record.progressSync).toEqual(seeded.progressSync);
  expect(requests).toEqual([]);
});

test('a lab URL in a fresh profile does not fall back to the classroom API', async ({ page }) => {
  const requests: string[] = []; page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/')) requests.push(r.url()); });
  await page.goto(`/workspace?session=${crypto.randomUUID()}&local=lab`);
  await expect(page.getByRole('heading', { name: 'Session recovery needs attention' })).toBeVisible();
  expect(requests).toEqual([]);
});
