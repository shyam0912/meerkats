import { LAB, waterLabVersion } from '../../contracts/lab-content.js';
import { PLANT, plantVersion } from '../../contracts/plant-content.js';
import { FRACTIONS, fractionsVersion } from '../../contracts/fractions-content.js';
import { initialFractionState, placeFractionPiece } from '../../contracts/fractions.js';
import { wholePlant } from '../../contracts/plant.js';
import { COUNTING, countingVersion } from '../../contracts/counting-content.js';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createServer } from 'node:net';
import EmbeddedPostgres from 'embedded-postgres';
import { connect } from '../src/db/connection.js';
import { applyMigrations } from '../src/db/migrate.js';
import { seedIdentity } from '../src/db/seed.js';
import { parseEnv } from '../src/config/env.js';
import { buildApp } from '../src/app.js';
import { migrateWhiteboard, whiteboardV3Schema, whiteboardV4Schema, type SaveRequest, type SerializedV1 } from '../../contracts/index.js';
import { memberships } from '../src/db/schema.js';
import { eq } from 'drizzle-orm';
import { seedCatalog, publishVersion } from '../src/modules/catalog.js';
import { DEMO, demoVersion } from '../../contracts/demo.js';
import { CHEMISTRY, chemistryVersion } from '../../contracts/chemistry.js';
import { catalogSchema, initialProgress, lessonVersionSchema, type ProgressSave } from '../../contracts/lesson.js';

let postgres: EmbeddedPostgres;
let connection: ReturnType<typeof connect>;
let app: ReturnType<typeof buildApp>;
let other: ReturnType<typeof buildApp>;
let directory: string;
const schoolId = randomUUID(); const userId = randomUUID();
const identity = () => ({ id: randomUUID(), context: { classId: 'prototype:class:1', subjectId: 'prototype:subject:science', classLabel: 'STD 1', subjectLabel: 'Science' } });
function saveBody(sessionId: string): Omit<SaveRequest, 'document'> & { document: SerializedV1 } {
  return { mutationId: randomUUID(), baseServerRevision: 0, document: { schemaVersion: 1, id: randomUUID(),
    owner: { sessionId, classId: 'prototype:class:1', subjectId: 'prototype:subject:science', target: { kind: 'whiteboard' } },
    localRevision: 1, bounds: { width: 1200, height: 675 }, objects: [{ id: randomUUID(), kind: 'ink', tool: 'pen', color: '#000000', width: 3, points: [20, 20] }],
  } };
}
async function create() {
  const session = identity();
  expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: session })).statusCode).toBe(200);
  return session;
}
const put = (body: SaveRequest, client = app) => client.inject({ method: 'PUT', url: `/api/v1/sessions/${body.document.owner.sessionId}/documents/${body.document.id}`, payload: body });
beforeAll(async () => {
  const port = await new Promise<number>(resolve => { const server = createServer(); server.listen(0, '127.0.0.1', () => {
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('Port unavailable');
    server.close(() => resolve(address.port));
  }); });
  directory = await mkdtemp(join(tmpdir(), 'meerkats-pg-test-'));
  const password = randomUUID();
  // Unique disposable cluster; never reads DATABASE_URL or touches the development database.
  postgres = new EmbeddedPostgres({ databaseDir: directory, user: 'postgres', password, port, persistent: true,
    authMethod: 'scram-sha-256', initdbFlags: ['--encoding=UTF8'], postgresFlags: ['-h', '127.0.0.1'], onLog: () => {}, onError: () => {} });
  await postgres.initialise(); await postgres.start(); await postgres.createDatabase('meerkats_test');
  const url = `postgresql://postgres:${password}@127.0.0.1:${port}/meerkats_test`;
  await applyMigrations(url); await applyMigrations(url);
  connection = connect(url);
  await seedCatalog(connection.db);
  const config = parseEnv({ NODE_ENV: 'test', DATABASE_URL: url, DEV_IDENTITY_ENABLED: 'true', DEV_USER_ID: userId,
    DEV_SCHOOL_ID: schoolId, ALLOWED_ORIGIN: 'http://127.0.0.1:5173' });
  await seedIdentity(connection.db, config); app = buildApp(connection.db, config);
  const otherConfig = { ...config, DEV_USER_ID: randomUUID(), DEV_SCHOOL_ID: randomUUID() };
  await seedIdentity(connection.db, otherConfig); other = buildApp(connection.db, otherConfig);
});
afterAll(async () => {
  await app?.close(); await other?.close(); await connection?.pool.end(); if (postgres) await postgres.stop();
  // Only the unique temporary cluster created by this test may be removed; retry Windows process-handle release.
  if (directory && resolve(directory).startsWith(resolve(tmpdir()) + sep + 'meerkats-pg-test-'))
    await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
});

describe('real PostgreSQL API', () => {
  it('does not treat a device-local lab as a registered classroom lesson', async () => {
    expect(lessonVersionSchema.safeParse(waterLabVersion).success).toBe(true);
    const response = await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: {
      id: randomUUID(), lessonVersionId: LAB.version,
      context: { classId: null, subjectId: null, classLabel: '', subjectLabel: '' },
    } });
    expect(response.statusCode).toBe(404);
    expect(response.body).toContain('lesson_version_not_found');
  });
  it('rejects lab progress for a pinned existing classroom session without updating it', async () => {
    const id = randomUUID();
    const session = { id, lessonVersionId: FRACTIONS.version,
      context: { classId: FRACTIONS.class, subjectId: FRACTIONS.subject, classLabel: 'Standard 3', subjectLabel: 'Mathematics' } };
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: session })).statusCode).toBe(200);
    const before = await app.inject({ method: 'GET', url: '/api/v1/sessions/' + id });
    const response = await app.inject({ method: 'PUT', url: '/api/v1/sessions/' + id + '/progress', payload: {
      mutationId: randomUUID(), baseServerRevision: 0, progress: initialProgress(waterLabVersion),
    } });
    expect(response.statusCode).toBe(400);
    const after = await app.inject({ method: 'GET', url: '/api/v1/sessions/' + id });
    expect(after.json()).toEqual(before.json());
  });
  it('round-trips fraction placements in UTF8 with exact retries, revision checks and tenant isolation', async () => {
    expect((await connection.pool.query('SHOW server_encoding')).rows[0].server_encoding).toBe('UTF8');
    const session = { id: randomUUID(), lessonVersionId: FRACTIONS.version,
      context: { classId: FRACTIONS.class, subjectId: FRACTIONS.subject, classLabel: 'Standard 3', subjectLabel: 'ഗണിതം' } };
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: session })).statusCode).toBe(200);
    const activity = fractionsVersion.activities[0]!;
    if (activity.kind !== 'fraction-board') throw new Error('Fraction fixture');
    const progress = initialProgress(fractionsVersion); progress.localRevision = 1;
    progress.states[FRACTIONS.activity] = { ...placeFractionPiece(activity.config, initialFractionState(activity.config),
      activity.config.pieceIds[0]!, { lane: 'bottom', start: 2 }), language: 'ml' };
    const body = { mutationId: randomUUID(), baseServerRevision: 0, progress }, url = `/api/v1/sessions/${session.id}/progress`;
    const response = await app.inject({ method: 'PUT', url, payload: body }); expect(response.statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url, payload: body })).json()).toEqual(response.json());
    expect((await app.inject({ method: 'PUT', url, payload: { ...body, mutationId: randomUUID() } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'PUT', url, payload: { ...body, progress: { ...progress, localRevision: 2 } } })).statusCode).toBe(409);
    expect((await other.inject({ method: 'PUT', url, payload: body })).statusCode).toBe(404);
    const restored = (await app.inject(`/api/v1/sessions/${session.id}`)).json();
    expect(restored.progress).toEqual(progress); expect(restored.progressServerRevision).toBe(1);
    expect(restored.context.subjectLabel).toBe('ഗണിതം');
    expect((await app.inject(`/api/v1/lesson-versions/${FRACTIONS.version}`)).json()).toEqual(fractionsVersion);
  });
  it('rejects malformed and config-foreign fractions without changing the previous valid server state', async () => {
    const session = { id: randomUUID(), lessonVersionId: FRACTIONS.version,
      context: { classId: FRACTIONS.class, subjectId: FRACTIONS.subject, classLabel: 'Standard 3', subjectLabel: 'Mathematics' } };
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: session })).statusCode).toBe(200);
    const progress = initialProgress(fractionsVersion), state = progress.states[FRACTIONS.activity]!;
    if (state.kind !== 'fraction-board') throw new Error('Fraction state');
    const invalidStates = [
      { ...state, pieces: state.pieces.slice(1) },
      { ...state, pieces: Array(6).fill(state.pieces[0]) },
      { ...state, pieces: state.pieces.map(p => ({ ...p, id: randomUUID() })) },
      { ...state, pieces: state.pieces.map(p => ({ ...p, placement: { lane: 'top', start: 0 } })) },
      { ...state, pieces: state.pieces.map((p, i) => i === 0 ? { ...p, placement: { lane: 'top', start: 3 } } : p) },
      { ...state, pieces: state.pieces.map((p, i) => i === 0 ? { ...p, placement: { lane: 'top', start: .5 } } : p) },
      { ...state, kind: 'unknown-fraction' },
    ];
    for (const invalid of invalidStates) {
      const payload = { mutationId: randomUUID(), baseServerRevision: 0,
        progress: { ...progress, localRevision: 1, states: { [FRACTIONS.activity]: invalid } } };
      expect((await app.inject({ method: 'PUT', url: `/api/v1/sessions/${session.id}/progress`, payload })).statusCode).toBe(400);
      const restored = (await app.inject(`/api/v1/sessions/${session.id}`)).json();
      expect(restored.progress).toEqual(progress); expect(restored.progressServerRevision).toBe(0);
    }
  });
  it('accepts bounded counting progress, retains exact retries and rejects malformed or stale saves', async () => {
    const session = { id: randomUUID(), lessonVersionId: COUNTING.version, context: { classId: COUNTING.class, subjectId: COUNTING.subject, classLabel: 'Standard 1', subjectLabel: 'Mathematics' } };
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: session })).statusCode).toBe(200);
    const progress = initialProgress(countingVersion); progress.localRevision = 1;
    const state = progress.states[COUNTING.activity]!; if (state.kind !== 'counting-board') throw new Error('fixture');
    state.language = 'ml'; state.counters[0]!.y = 200;
    const request = { mutationId: randomUUID(), baseServerRevision: 0, progress };
    const send = (payload: unknown) => app.inject({ method: 'PUT', url: '/api/v1/sessions/' + session.id + '/progress', payload: payload as object });
    expect((await send(request)).statusCode).toBe(200); expect((await send(request)).statusCode).toBe(200);
    const bad = structuredClone(request); bad.mutationId = randomUUID(); bad.baseServerRevision = 1;
    const badState = bad.progress.states[COUNTING.activity]!; if (badState.kind !== 'counting-board') throw new Error('fixture');
    badState.counters[0]!.id = randomUUID(); expect((await send(bad)).statusCode).toBe(400);
    expect((await send({ ...request, mutationId: randomUUID() })).statusCode).toBe(409);
    const restored = (await app.inject({ url: '/api/v1/sessions/' + session.id })).json(); expect(restored.progress).toEqual(progress);
  });
  it('roundtrips exact v4 Unicode and protects it from old-version writes while retaining old retries', async () => {
    const old = saveBody((await create()).id); expect((await put(old)).statusCode).toBe(200);
    const migrated = migrateWhiteboard(old.document);
    const text = { id: randomUUID(), kind: 'text', text: 'English മലയാളം\nക്ഷേത്രം, ക്ക — H₂O', font: 'noto-sans-malayalam', fontSize: 32,
      color: '#214f45', origin: { x: 50, y: 50 }, size: { width: 400, height: 116 } };
    const document = whiteboardV4Schema.parse({ ...migrated, schemaVersion: 4, pages: migrated.pages.map(p => ({ ...p, shapes: [], texts: [text] })), deletedPages: [] });
    const save = { mutationId: randomUUID(), baseServerRevision: 1, document };
    expect((await put(save)).statusCode).toBe(200); expect((await put(old)).statusCode).toBe(200);
    expect((await put({ ...old, mutationId: randomUUID(), baseServerRevision: 2 })).statusCode).toBe(409);
    expect((await put({ ...save, mutationId: randomUUID(), baseServerRevision: 1 })).statusCode).toBe(409);
    const recovered = (await app.inject({ url: `/api/v1/sessions/${document.owner.sessionId}` })).json();
    expect(recovered.documents.find((d: { document: { id: string } }) => d.document.id === document.id).document).toEqual(document);
    expect((await put({ ...save, mutationId: randomUUID(), baseServerRevision: 2, document: { ...document, schemaVersion: 5 } } as unknown as SaveRequest)).statusCode).toBe(400);
    expect((await put({ ...save, mutationId: randomUUID(), baseServerRevision: 2, document: { ...document,
      pages: document.pages.map(p => ({ ...p, texts: [{ ...p.texts[0], font: 'untrusted-font' }] })) } } as unknown as SaveRequest)).statusCode).toBe(400);
    for (const value of ['null\0character', 'unpaired\ud800'])
      expect((await put({ ...save, mutationId: randomUUID(), baseServerRevision: 2, document: { ...document,
        pages: document.pages.map(p => ({ ...p, texts: [{ ...p.texts[0], text: value }] })) } } as unknown as SaveRequest)).statusCode).toBe(400);
  });
  it('saves rotated v3 boxes without rewriting earlier retries and rejects stale pre-edit overwrites', async () => {
    const legacy = saveBody((await create()).id); const v2 = migrateWhiteboard(legacy.document);
    const shape = { id: randomUUID(), kind: 'shape', shape: 'rectangle', origin: { x: 200, y: 200 }, size: { width: 200, height: 150 }, color: '#225eaf', width: 8 };
    const document = whiteboardV3Schema.parse({ ...v2, schemaVersion: 3, pages: v2.pages.map(p => ({ ...p, shapes: [shape] })), deletedPages: [] });
    const before = { mutationId: randomUUID(), baseServerRevision: 0, document };
    expect((await put(before)).statusCode).toBe(200);
    const edited = whiteboardV3Schema.parse({ ...document, localRevision: document.localRevision + 1,
      pages: document.pages.map(p => ({ ...p, shapes: [{ ...shape, rotation: 35 }] })) });
    const next = { mutationId: randomUUID(), baseServerRevision: 1, document: edited };
    expect((await put(next)).statusCode).toBe(200);
    expect((await put(before)).statusCode).toBe(200);
    expect((await put({ ...before, mutationId: randomUUID(), baseServerRevision: 1 })).statusCode).toBe(409);
    const recovered = (await app.inject({ url: `/api/v1/sessions/${document.owner.sessionId}` })).json();
    expect(recovered.documents.find((d: { document: { id: string } }) => d.document.id === document.id).document).toEqual(edited);
    const invalid = { ...next, mutationId: randomUUID(), baseServerRevision: 2, document: { ...edited,
      pages: edited.pages.map(p => ({ ...p, shapes: [{ ...shape, rotation: 999 }] })) } };
    expect((await put(invalid as SaveRequest)).statusCode).toBe(400);
  });
  it('saves v3 geometry, preserves exact v2 retries and rejects downgrade or malformed shapes', async () => {
    const legacy = saveBody((await create()).id);
    const v2 = { ...legacy, document: migrateWhiteboard(legacy.document) };
    const receipt = (await put(v2)).json();
    const document = whiteboardV3Schema.parse({ ...v2.document, schemaVersion: 3, localRevision: 3,
      pages: v2.document.pages.map(p => ({ ...p, shapes: [{ id: randomUUID(), kind: 'shape', shape: 'circle', center: { x: 200, y: 200 }, radius: 60, color: '#000000', width: 4 }] })), deletedPages: [] });
    const request = { mutationId: randomUUID(), baseServerRevision: 1, document };
    expect((await put(request)).statusCode).toBe(200);
    expect((await put(v2)).json()).toEqual(receipt);
    expect((await put({ ...v2, mutationId: randomUUID(), baseServerRevision: 2 })).json()).toEqual({ error: 'document_version_downgrade' });
    expect((await put({ ...request, mutationId: randomUUID() })).statusCode).toBe(409);
    expect((await put(request, other)).statusCode).toBe(404);
    const invalid = { ...request, mutationId: randomUUID(), baseServerRevision: 2, document: { ...document, pages: [{ ...document.pages[0], shapes: [{ ...document.pages[0]!.shapes[0], radius: -1 }] }] } };
    expect((await app.inject({ method: 'PUT', url: `/api/v1/sessions/${legacy.document.owner.sessionId}/documents/${document.id}`, payload: invalid })).statusCode).toBe(400);
    expect((await app.inject(`/api/v1/sessions/${legacy.document.owner.sessionId}`)).json().documents[0].document).toEqual(document);
  });
  it('migrates a board, saves ordered pages and blocks downgrades without breaking exact v1 retries', async () => {
    const body = saveBody((await create()).id); const original = (await put(body)).json();
    const document = migrateWhiteboard(body.document);
    document.pages.push({ id: randomUUID(), background: 'grid', objects: [] });
    document.activePageId = document.pages[1]!.id;
    const update = { mutationId: randomUUID(), baseServerRevision: 1, document };
    expect((await put(update)).statusCode).toBe(200);
    expect((await put(body)).json()).toEqual(original);
    expect((await put({ ...body, mutationId: randomUUID(), baseServerRevision: 2 })).json()).toEqual({ error: 'document_version_downgrade' });
    expect((await put({ ...update, mutationId: randomUUID() })).statusCode).toBe(409);
    expect((await put({ ...update, mutationId: randomUUID(), baseServerRevision: 2 }, other)).statusCode).toBe(404);
    expect((await app.inject(`/api/v1/sessions/${body.document.owner.sessionId}`)).json().documents[0]).toMatchObject({ serverRevision: 2, document });
  });
  it('rejects malformed v2 page identities, counts, backgrounds and annotation versions', async () => {
    const body = saveBody((await create()).id); const document = migrateWhiteboard(body.document);
    for (const invalid of [
      { ...document, pages: [document.pages[0], document.pages[0]] },
      { ...document, activePageId: randomUUID() },
      { ...document, pages: Array.from({ length: 21 }, () => ({ ...document.pages[0], id: randomUUID() })) },
      { ...document, pages: [{ ...document.pages[0], background: 'unknown' }] },
      { ...document, owner: { ...document.owner, target: { kind: 'annotation', sceneId: 'neutral-shapes-v1' } } },
    ]) expect((await app.inject({ method: 'PUT', url: `/api/v1/sessions/${body.document.owner.sessionId}/documents/${document.id}`, payload: { ...body, document: invalid } })).statusCode).toBe(400);
    expect((await app.inject(`/api/v1/sessions/${body.document.owner.sessionId}`)).json().documents).toEqual([]);
  });
  it('applies migrations repeatably and reports readiness', async () => {
    expect((await app.inject('/api/v1/ready')).statusCode).toBe(200);
    const result = await connection.pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
    expect(result.rows.map((r: { tablename: string }) => r.tablename)).toEqual(expect.arrayContaining(['schools', 'users', 'school_memberships', 'teaching_sessions', 'documents', 'save_receipts']));
  });
  it('creates, retrieves and safely retries session creation', async () => {
    const session = await create();
    expect((await app.inject(`/api/v1/sessions/${session.id}`)).json()).toEqual({ ...session, documents: [] });
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: session })).statusCode).toBe(200);
  });
  it('saves, increments server revisions and retrieves exact committed ink', async () => {
    const session = await create(); const body = saveBody(session.id);
    const first = await put(body); expect(first.statusCode).toBe(200); expect(first.json()).toMatchObject({ serverRevision: 1, durable: true });
    const second = await put({ ...body, mutationId: randomUUID(), baseServerRevision: 1, document: { ...body.document, localRevision: 2, objects: [] } });
    expect(second.json()).toMatchObject({ serverRevision: 2 });
    expect((await app.inject(`/api/v1/sessions/${session.id}`)).json().documents[0]).toMatchObject({ serverRevision: 2, document: { objects: [], localRevision: 2 } });
  });
  it('returns identical acknowledgement on duplicate retry and rejects changed mutation reuse', async () => {
    const body = saveBody((await create()).id); const first = await put(body);
    expect((await put(body)).json()).toEqual(first.json());
    expect((await put({ ...body, document: { ...body.document, objects: [] } })).json()).toEqual({ error: 'mutation_reused' });
  });
  it('rejects stale saves without replacing the newer document', async () => {
    const body = saveBody((await create()).id); await put(body);
    expect((await put({ ...body, mutationId: randomUUID() })).statusCode).toBe(409);
    expect((await app.inject(`/api/v1/sessions/${body.document.owner.sessionId}`)).json().documents[0].serverRevision).toBe(1);
  });
  it('serializes concurrent first saves and acknowledges only one', async () => {
    const body = saveBody((await create()).id);
    const results = await Promise.all([put(body), put({ ...body, mutationId: randomUUID() })]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);
  });
  it('denies cross-school reads, session collisions and writes', async () => {
    const session = await create(); const body = saveBody(session.id); await put(body);
    expect((await other.inject(`/api/v1/sessions/${session.id}`)).statusCode).toBe(404);
    expect((await other.inject({ method: 'POST', url: '/api/v1/sessions', payload: session })).statusCode).toBe(404);
    expect((await put(body, other)).statusCode).toBe(404);
  });
  it('rejects malformed ink, unsupported versions, extra school IDs and ownership mismatch', async () => {
    const session = await create(); const body = saveBody(session.id);
    for (const document of [{ ...body.document, schemaVersion: 99 }, { ...body.document, objects: [{ ...body.document.objects[0], points: [1] }] }]) {
      expect((await app.inject({ method: 'PUT', url: `/api/v1/sessions/${session.id}/documents/${body.document.id}`, payload: { ...body, document } })).statusCode).toBe(400);
    }
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { ...session, schoolId } })).statusCode).toBe(400);
    expect((await put({ ...body, document: { ...body.document, owner: { ...body.document.owner, classId: 'wrong' } } })).statusCode).toBe(400);
  });
  it('rejects unapproved origin and oversized payloads', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', headers: { origin: 'https://untrusted.example' }, payload: identity() })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { ...identity(), extra: 'x'.repeat(2200000) } })).statusCode).toBe(413);
  });
  it('checks active membership on every request', async () => {
    await connection.db.update(memberships).set({ active: 0 }).where(eq(memberships.userId, userId));
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: identity() })).statusCode).toBe(403);
    await connection.db.update(memberships).set({ active: 1 }).where(eq(memberships.userId, userId));
  });
  it('does not allow an owned session to reuse another session document ID or target slot', async () => {
    const body = saveBody((await create()).id); await put(body);
    const anotherSession = await create();
    expect((await put({ ...body, mutationId: randomUUID(), document: { ...body.document, owner: { ...body.document.owner, sessionId: anotherSession.id } } })).statusCode).toBe(404);
    expect((await put({ ...body, mutationId: randomUUID(), document: { ...body.document, id: randomUUID() } })).json()).toEqual({ error: 'anchor_conflict' });
  });
  it('returns the original retry receipt even after the document advances', async () => {
    const body = saveBody((await create()).id); const original = (await put(body)).json();
    await put({ ...body, mutationId: randomUUID(), baseServerRevision: 1, document: { ...body.document, localRevision: 2, objects: [] } });
    expect((await put(body)).json()).toEqual(original);
    expect((await app.inject(`/api/v1/sessions/${body.document.owner.sessionId}`)).json().documents[0].serverRevision).toBe(2);
  });
  it('never overwrites another school when two new documents concurrently claim the same UUID', async () => {
    const firstSession = await create(); const secondSession = identity();
    expect((await other.inject({ method: 'POST', url: '/api/v1/sessions', payload: secondSession })).statusCode).toBe(200);
    const firstBody = saveBody(firstSession.id);
    const secondBody = { ...saveBody(secondSession.id), document: { ...firstBody.document, owner: { ...firstBody.document.owner, sessionId: secondSession.id } } };
    const results = await Promise.all([put(firstBody), put(secondBody, other)]);
    expect(results.filter(result => result.statusCode === 200)).toHaveLength(1);
    expect(results.filter(result => [404, 409].includes(result.statusCode))).toHaveLength(1);
    const first = (await app.inject(`/api/v1/sessions/${firstSession.id}`)).json();
    const second = (await other.inject(`/api/v1/sessions/${secondSession.id}`)).json();
    for (const session of [first, second])
      for (const document of session.documents) expect(document.document.owner.sessionId).toBe(session.id);
  });
});

describe('Phase 5 chemistry publication and progress', () => {
  it('seeds the exact source-mapped version idempotently without changing the neutral demo', async () => {
    await seedCatalog(connection.db);
    const catalog = catalogSchema.parse((await app.inject('/api/v1/catalog')).json());
    expect(catalog.lessons.find(l => l.id === CHEMISTRY.lesson)?.publishedVersionId).toBe(CHEMISTRY.version);
    expect((await app.inject(`/api/v1/lesson-versions/${CHEMISTRY.version}`)).json()).toEqual(chemistryVersion);
    expect((await app.inject(`/api/v1/lesson-versions/${DEMO.version}`)).json()).toEqual(demoVersion);
    await expect(connection.pool.query('UPDATE lesson_versions SET version = 55 WHERE id = $1', [CHEMISTRY.version])).rejects.toThrow('immutable');
  });
  it('persists chemistry runtime through the existing protocol and rejects invalid or foreign state', async () => {
    const session = { id: randomUUID(), lessonVersionId: CHEMISTRY.version,
      context: { classId: CHEMISTRY.class, subjectId: CHEMISTRY.subject, classLabel: 'Standard X', subjectLabel: 'Chemistry' } };
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: session })).statusCode).toBe(200);
    const body: ProgressSave = { mutationId: randomUUID(), baseServerRevision: 0, progress: initialProgress(chemistryVersion) };
    const activity = chemistryVersion.activities[4]!;
    body.progress.currentActivityId = activity.id;
    body.progress.states[activity.id] = { kind: 'molecule-builder', structureId: 'methylbutane', visibleCount: 5, candidateId: null,
      direction: null, revealed: false, nameParts: ['branch'], focusPart: 'branch' };
    const url = `/api/v1/sessions/${session.id}/progress`;
    const response = await app.inject({ method: 'PUT', url, payload: body }); expect(response.statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url, payload: body })).json()).toEqual(response.json());
    expect((await app.inject(`/api/v1/sessions/${session.id}`)).json().progress).toEqual(body.progress);
    expect((await other.inject({ method: 'PUT', url, payload: body })).statusCode).toBe(404);
    const malformed = { ...body, mutationId: randomUUID(), baseServerRevision: 1, progress: { ...body.progress,
      states: { ...body.progress.states, [activity.id]: { ...body.progress.states[activity.id], structureId: 'invented' } } } };
    expect((await app.inject({ method: 'PUT', url, payload: malformed })).statusCode).toBe(400);
    await expect(publishVersion(connection.db, { ...chemistryVersion, id: randomUUID(), version: 2,
      activities: [{ ...activity, config: { stage: 'name', structures: [] } }] })).rejects.toThrow();
  });
});

describe('Phase 4 catalog, immutable lessons and durable activity progress', () => {
  const lessonIdentity = () => ({ id: randomUUID(), lessonVersionId: DEMO.version,
    context: { classId: DEMO.class, subjectId: DEMO.subject, classLabel: 'Demo class', subjectLabel: 'Visual exploration' } });
  async function lessonSession() {
    const session = lessonIdentity();
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: session })).statusCode).toBe(200);
    return session;
  }
  const progressBody = (): ProgressSave => ({ mutationId: randomUUID(), baseServerRevision: 0, progress: initialProgress(demoVersion) });
  const progressPut = (id: string, payload: ProgressSave, client = app) => client.inject({ method: 'PUT', url: `/api/v1/sessions/${id}/progress`, payload });
  it('retrieves the ordered shared neutral catalog and exact published version', async () => {
    const response = await app.inject('/api/v1/catalog'); expect(response.statusCode).toBe(200);
    const catalog = catalogSchema.parse(response.json()); expect(catalog.nodes.map(n => n.kind)).toContain('topic');
    expect(catalog.lessons[0]?.publishedVersionId).toBe(DEMO.version);
    expect(lessonVersionSchema.parse((await app.inject(`/api/v1/lesson-versions/${DEMO.version}`)).json())).toEqual(demoVersion);
    expect((await app.inject(`/api/v1/lesson-versions/${randomUUID()}`)).statusCode).toBe(404);
  });
  it('denies catalog access without active membership', async () => {
    await connection.db.update(memberships).set({ active: 0 }).where(eq(memberships.schoolId, schoolId));
    try {
      expect((await app.inject('/api/v1/catalog')).statusCode).toBe(403);
      expect((await app.inject(`/api/v1/lesson-versions/${DEMO.version}`)).statusCode).toBe(403);
    } finally { await connection.db.update(memberships).set({ active: 1 }).where(eq(memberships.schoolId, schoolId)); }
  });
  it('rejects malformed definitions, unknown kinds and unsupported schemas at publication', async () => {
    await expect(publishVersion(connection.db, { ...demoVersion, schemaVersion: 99 })).rejects.toThrow();
    await expect(publishVersion(connection.db, { ...demoVersion, activities: [{ ...demoVersion.activities[0], kind: 'unknown' }] })).rejects.toThrow();
    await expect(publishVersion(connection.db, { ...demoVersion, activities: [] })).rejects.toThrow();
  });
  it('enforces published immutability in PostgreSQL, including direct update/delete', async () => {
    await expect(connection.pool.query('UPDATE lesson_versions SET version = 55 WHERE id = $1', [DEMO.version])).rejects.toThrow('immutable');
    await expect(connection.pool.query('DELETE FROM lesson_versions WHERE id = $1', [DEMO.version])).rejects.toThrow('immutable');
    await seedCatalog(connection.db);
    expect((await app.inject(`/api/v1/lesson-versions/${DEMO.version}`)).json()).toEqual(demoVersion);
  });
  it('keeps an existing session pinned after publishing a newer definition', async () => {
    const session = await lessonSession(); const next = { ...demoVersion, id: randomUUID(), version: 2, title: 'Updated original demo' };
    await publishVersion(connection.db, next);
    const restored = (await app.inject(`/api/v1/sessions/${session.id}`)).json();
    expect(restored.lessonVersionId).toBe(DEMO.version);
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { ...session, lessonVersionId: next.id } })).statusCode).toBe(409);
    await expect(connection.pool.query('UPDATE teaching_sessions SET lesson_version_id = $1 WHERE id = $2', [next.id, session.id])).rejects.toThrow('immutable');
    expect((await app.inject(`/api/v1/lesson-versions/${DEMO.version}`)).json().title).toBe(demoVersion.title);
  });
  it('rejects inconsistent lesson context and unknown pins', async () => {
    const session = lessonIdentity();
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { ...session, context: { ...session.context, classId: 'other' } } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { ...session, lessonVersionId: randomUUID() } })).statusCode).toBe(404);
  });
  it('persists bounded progress with exact idempotent retries and optimistic concurrency', async () => {
    const session = await lessonSession(); const body = progressBody();
    const reveal = demoVersion.activities[2]!;
    body.progress.currentActivityId = reveal.id; body.progress.states[reveal.id] = { kind: 'reveal', revealed: 2 }; body.progress.localRevision = 2;
    const first = await progressPut(session.id, body); expect(first.statusCode).toBe(200);
    expect((await progressPut(session.id, body)).json()).toEqual(first.json());
    expect((await progressPut(session.id, { ...body, mutationId: randomUUID() })).statusCode).toBe(409);
    expect((await progressPut(session.id, { ...body, progress: { ...body.progress, localRevision: 3 } })).statusCode).toBe(409);
    const restored = (await app.inject(`/api/v1/sessions/${session.id}`)).json(); expect(restored.progress).toEqual(body.progress); expect(restored.progressServerRevision).toBe(1);
  });
  it('rejects foreign activity state and bounds violations; never exposes another school session', async () => {
    const session = await lessonSession(); const body = progressBody();
    expect((await progressPut(session.id, body, other)).statusCode).toBe(404);
    expect((await other.inject(`/api/v1/sessions/${session.id}`)).statusCode).toBe(404);
    expect((await progressPut(session.id, { ...body, progress: { ...body.progress, currentActivityId: randomUUID() } })).statusCode).toBe(400);
    const reveal = demoVersion.activities[2]!;
    expect((await progressPut(session.id, { ...body, progress: { ...body.progress, states: { ...body.progress.states, [reveal.id]: { kind: 'reveal', revealed: 5 } } } })).statusCode).toBe(400);
    expect((await progressPut(session.id, { ...body, progress: { ...body.progress, lessonVersionId: randomUUID() } })).statusCode).toBe(400);
  });
  it('validates version/activity/scene annotation ownership on save', async () => {
    const session = await lessonSession(); const activity = demoVersion.activities[0]!;
    const body = saveBody(session.id);
    body.document.owner = { sessionId: session.id, classId: DEMO.class, subjectId: DEMO.subject, target: { kind: 'annotation', lessonVersionId: DEMO.version, activityId: activity.id, sceneId: activity.sceneId } };
    expect((await put(body)).statusCode).toBe(200);
    const wrong = { ...body, mutationId: randomUUID(), document: { ...body.document, id: randomUUID(), owner: { ...body.document.owner, target: { kind: 'annotation' as const, lessonVersionId: DEMO.version, activityId: randomUUID(), sceneId: activity.sceneId } } } };
    expect((await put(wrong)).statusCode).toBe(400);
  });
});

 it('persists plant state in UTF8 with stable IDs, exact retries and strict target validation', async () => {
   expect((await connection.pool.query('SHOW server_encoding')).rows[0].server_encoding).toBe('UTF8');
   const session={id:randomUUID(),lessonVersionId:PLANT.version,context:{classId:PLANT.class,subjectId:PLANT.subject,classLabel:'Standard 2',subjectLabel:'പരിസരപഠനം'}};
   expect((await app.inject({method:'POST',url:'/api/v1/sessions',payload:session})).statusCode).toBe(200);
   const progress=initialProgress(plantVersion),state=progress.states[PLANT.activity]!;
   if(state.kind!=='plant-builder')throw new Error('Plant fixture');
   progress.states[PLANT.activity]={...wholePlant(state),language:'ml',demonstration:'water'};progress.localRevision=1;
   const body={mutationId:randomUUID(),baseServerRevision:0,progress};
   const response=await app.inject({method:'PUT',url:'/api/v1/sessions/'+session.id+'/progress',payload:body});
   expect(response.statusCode).toBe(200);
   expect((await app.inject({method:'PUT',url:'/api/v1/sessions/'+session.id+'/progress',payload:body})).json()).toEqual(response.json());
   expect((await app.inject('/api/v1/sessions/'+session.id)).json().progress).toEqual(progress);
   const bad=structuredClone(progress);const invalid=bad.states[PLANT.activity]!;if(invalid.kind!=='plant-builder')throw new Error('Plant state');
   invalid.parts[0]!.slot='flower';
   expect((await app.inject({method:'PUT',url:'/api/v1/sessions/'+session.id+'/progress',payload:{mutationId:randomUUID(),baseServerRevision:1,progress:bad}})).statusCode).toBe(400);
   expect((await app.inject('/api/v1/sessions/'+session.id)).json().progress).toEqual(progress);
 });
