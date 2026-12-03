import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { waterLabVersion, waterLabConfig, LAB } from '../../contracts/lab-content';
import { transferWater } from '../../contracts/lab';
import { prepareLabLaunch } from '../labs/launch';
import { createLessonSession, sessionReducer } from '../drawing/session';
import { deserializeSession, serializeSession, snapshotSchema } from './serialization';
import { newRecord, SessionRepository, localRecordSchema } from './database';
import { PersistenceController } from './controller';
import { bundledVersions } from '../../contracts/catalog-content';

function fixture() {
  const launch = prepareLabLaunch(waterLabVersion);
  const session = createLessonSession({ sessionId: launch.identity.id, classId: null, subjectId: null }, launch.version);
  const state = session.lesson!.progress.states[LAB.activity]!;
  if (state.kind !== 'chemistry-lab') throw new Error('Lab fixture');
  state.apparatus[0]!.cap = 'open';
  const next = transferWater(waterLabConfig, state, { sourceId: state.apparatus[0]!.id, destinationId: state.apparatus[1]!.id, requestedUl: 10000, operation: 'pour' }).state;
  const committed = sessionReducer(session, { type: 'activity-state', id: LAB.activity, state: next });
  return serializeSession(committed, launch.identity, null);
}
it('round-trips class-independent lab progress and independent ink ownership without a new envelope', async () => {
  const snapshot = fixture(); const repo = new SessionRepository(crypto.randomUUID());
  const saved = await repo.save(newRecord(snapshot)), recovered = await repo.load(snapshot.identity.id);
  expect(recovered).toEqual(saved); expect(snapshot.schemaVersion).toBe(1);
  expect(serializeSession(deserializeSession(snapshot), snapshot.identity, null)).toEqual(snapshot);
  expect(snapshot.lesson!.progress.localRevision).toBe(1);
  expect(Object.values(snapshot.annotations)[0]!.owner.target).toEqual({ kind: 'annotation', lessonVersionId: LAB.version, activityId: LAB.activity, sceneId: LAB.scene });
  const forged = structuredClone(snapshot); forged.identity.context.classLabel = 'Standard 2';
  expect(snapshotSchema.safeParse(forged).success).toBe(false);
});
it('blocks every remote call even with an injected API and durable pending requests; retains retries exactly', async () => {
  const snapshot = fixture(), record = newRecord(snapshot), repo = new SessionRepository(crypto.randomUUID());
  record.sync[snapshot.whiteboard.id] = { serverRevision: 0, acknowledgedLocalRevision: -1, pending: {
    mutationId: crypto.randomUUID(), baseServerRevision: 0, document: structuredClone(snapshot.whiteboard) } };
  record.progressSync = { serverRevision: 0, acknowledgedLocalRevision: -1, pending: {
    mutationId: crypto.randomUUID(), baseServerRevision: 0, progress: structuredClone(snapshot.lesson!.progress) } };
  const stored = await repo.save(record);
  const remote = { create: vi.fn(), get: vi.fn(), save: vi.fn(), saveProgress: vi.fn() }, notify = vi.fn();
  const controller = new PersistenceController(snapshot, notify, repo, remote, stored);
  const newer = structuredClone(snapshot); newer.lesson!.progress.localRevision++;
  controller.update(newer); expect(controller.canLeave).toBe(false); await controller.flush();
  await controller.sync(); controller.resume(); controller.stop();
  for (const fn of Object.values(remote)) expect(fn).not.toHaveBeenCalled();
  const recovered = await repo.load(snapshot.identity.id);
  expect(recovered!.snapshot).toEqual(newer); expect(recovered!.sync).toEqual(stored.sync);
  expect(recovered!.progressSync).toEqual(stored.progressSync); expect(controller.canLeave).toBe(true);
  expect(notify).toHaveBeenLastCalledWith('Saved on this device');
});
it('protects the previous valid snapshot on failed writes and does not claim durability', async () => {
  const snapshot = fixture(), repo = new SessionRepository(crypto.randomUUID()), saved = await repo.save(newRecord(snapshot));
  const notify = vi.fn(), controller = new PersistenceController(snapshot, notify, repo, undefined, saved);
  vi.spyOn(repo, 'save').mockRejectedValue(new Error('QuotaExceededError'));
  const next = structuredClone(snapshot); next.lesson!.progress.localRevision++;
  controller.update(next); await controller.flush();
  expect(await repo.load(snapshot.identity.id)).toEqual(saved); expect(controller.canLeave).toBe(false);
  expect(notify).toHaveBeenLastCalledWith('Needs attention · Device save failed'); controller.stop();
});
it('retains generation conflicts and rejects malformed saved lab contents without writing', async () => {
  const snapshot = fixture(), repo = new SessionRepository(crypto.randomUUID());
  const record = await repo.save(newRecord(snapshot));
  await expect(repo.save(newRecord(snapshot))).rejects.toThrow('another tab');
  const bad = structuredClone(record); const state = bad.snapshot.lesson!.progress.states[LAB.activity]!;
  if (state.kind !== 'chemistry-lab') throw new Error('Lab fixture'); state.ledger.inputUl++;
  expect(localRecordSchema.safeParse(bad).success).toBe(false);
  await expect(repo.save(bad)).rejects.toThrow(); expect(await repo.load(snapshot.identity.id)).toEqual(record);
});
it('keeps all existing activity kinds valid and outside the lab launch contract', () => {
  for (const version of bundledVersions) expect(() => prepareLabLaunch(version)).toThrow('device-local');
});
