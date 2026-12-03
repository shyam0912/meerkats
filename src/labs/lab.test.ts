import { describe, expect, it } from 'vitest';
import { LAB, waterLabConfig as config, waterLabVersion } from '../../contracts/lab-content';
import { equipmentDefinitions, equipmentDefinitionIds, initialLabState, labConfigSchema, labStateSchema,
  validLabState, transferWater, apparatusWithinBounds, type LabState } from '../../contracts/lab';
import { activitySchema, initialProgress, lessonVersionSchema, validProgress } from '../../contracts/lesson';
import { bundledVersions } from '../../contracts/catalog-content';
import { bundledVersions as publicVersions } from '../activities/public-catalog';
import { prepareLabLaunch } from './launch';

const initial = () => { const s = initialLabState(config); s.apparatus[0]!.cap = 'open'; return s; };
const move = (s: LabState, from: number, to: number, requestedUl: number, operation = 'pour') =>
  transferWater(config, s, { sourceId: s.apparatus[from]!.id, destinationId: s.apparatus[to]!.id, requestedUl, operation });
describe('water-only lab contracts', () => {
  it('has stable versioned definitions, bounded geometry and an isolated preview envelope', () => {
    expect(lessonVersionSchema.parse(waterLabVersion)).toEqual(waterLabVersion);
    expect(validProgress(waterLabVersion, initialProgress(waterLabVersion))).toBe(true);
    expect(initialLabState(config)).toEqual(initialLabState(config));
    expect(initialLabState(config).apparatus).not.toBe(config.initialApparatus);
    for (const id of equipmentDefinitionIds) {
      const d = equipmentDefinitions[id]; expect(d.id).toBe(id); expect(Object.isFrozen(d.geometry)).toBe(true);
      expect(Object.isFrozen(d.geometry.liquidRegion[0])).toBe(true);
      expect(d.geometry.liquidRegion).toHaveLength(4); expect(d.capacityUl).toBeGreaterThan(0);
    }
    expect([...bundledVersions, ...publicVersions].some(v => v.id === LAB.version)).toBe(false);
  });
  it('rejects unsupported policies, versions, material, unbounded values and extra fields', () => {
    for (const change of [{ persistence: 'server' }, { model: 'universal-chemistry' }, { allowedDefinitions: ['foreign'] },
      { allowedDefinitions: [equipmentDefinitionIds[0], equipmentDefinitionIds[0]] }, { extra: true }])
      expect(labConfigSchema.safeParse({ ...config, ...change }).success).toBe(false);
    const s = initial();
    for (const change of [{ schemaVersion: 2 }, { kind: 'lab' }, { model: 'water-transfer-v2' }, { language: 'xx' }, { pH: 7 },
      { ledger: { material: 'acid', inputUl: 200000, wasteUl: 0 } }, { ledger: { material: 'water', inputUl: Infinity, wasteUl: 0 } }])
      expect(labStateSchema.safeParse({ ...s, ...change }).success).toBe(false);
    expect(activitySchema.safeParse({ ...waterLabVersion.activities[0], unsupported: true }).success).toBe(false);
  });
  it('rejects duplicate/invalid identities, foreign definitions and unsupported caps', () => {
    const s = initial();
    for (const change of [{ id: 'not-an-id' }, { definitionId: 'foreign' }, { cap: 'none' },
      { contents: { material: 'acid', volumeUl: 200000 } }, { contents: { material: 'water', volumeUl: -1 } },
      { contents: { material: 'water', volumeUl: 0.5 } }, { contents: { material: 'water', volumeUl: NaN } }])
      expect(labStateSchema.safeParse({ ...s, apparatus: [{ ...s.apparatus[0], ...change }, ...s.apparatus.slice(1)] }).success).toBe(false);
    expect(labStateSchema.safeParse({ ...s, apparatus: [...s.apparatus, s.apparatus[1]] }).success).toBe(false);
    const repurposed = structuredClone(s); repurposed.apparatus[1]!.definitionId = 'test-tube-25-v1';
    expect(validLabState(config, repurposed)).toBe(false);
    expect(validLabState({ ...config, allowedDefinitions: ['beaker-250-v1'], initialApparatus: [] }, s)).toBe(false);
  });
  it('allows at most 12 instances and validates rotated body boundaries', () => {
    const s = initial();
    while (s.apparatus.length < 12) s.apparatus.push({ ...s.apparatus[1]!, id: crypto.randomUUID() });
    expect(validLabState(config, s)).toBe(true);
    expect(validLabState(config, { ...s, apparatus: [...s.apparatus, { ...s.apparatus[1], id: crypto.randomUUID() }] })).toBe(false);
    for (const orientation of [-180, -90, 0, 45, 180]) expect(apparatusWithinBounds({ ...s.apparatus[0]!, orientation })).toBe(true);
    expect(validLabState(config, { ...s, apparatus: s.apparatus.map(a => ({ ...a, position: { x: 0, y: 0 } })) })).toBe(false);
    expect(validLabState(config, { ...s, apparatus: s.apparatus.map(a => ({ ...a, orientation: 181 })) })).toBe(false);
  });
  it('enforces capacity and balanced input/waste, including an empty cleaned bench', () => {
    const s = initial(); s.apparatus[0]!.contents.volumeUl = 250001; s.ledger.inputUl = 250001;
    expect(validLabState(config, s)).toBe(false);
    expect(validLabState(config, { ...initial(), ledger: { material: 'water', inputUl: 200001, wasteUl: 0 } })).toBe(false);
    expect(validLabState(config, { ...initial(), apparatus: [], ledger: { material: 'water', inputUl: 200000, wasteUl: 200000 } })).toBe(true);
    expect(validLabState(config, { ...initial(), apparatus: [] })).toBe(false);
  });
  it('launches without fabricated curriculum associations and rejects non-lab launches', () => {
    const launch = prepareLabLaunch(waterLabVersion);
    expect(launch.identity.context).toEqual({ classId: null, subjectId: null, classLabel: '', subjectLabel: '' });
    expect(launch.url).toBe(`/workspace?session=${launch.identity.id}&local=lab`);
    expect(launch.version).toEqual(waterLabVersion); expect(prepareLabLaunch(waterLabVersion).identity.id).not.toBe(launch.identity.id);
    expect(() => prepareLabLaunch(bundledVersions[0])).toThrow();
    expect(() => prepareLabLaunch(waterLabVersion, 'invalid')).toThrow();
    expect(lessonVersionSchema.safeParse({ ...waterLabVersion, activities: [...waterLabVersion.activities, bundledVersions[0]!.activities[0]] }).success).toBe(false);
  });
});
describe('pure atomic water transfers', () => {
  it('moves exact integer quantities and never mutates inputs, IDs, pose, caps or ledger', () => {
    const s = initial(), before = structuredClone(s), result = move(s, 0, 1, 12345);
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.reason);
    expect(result.transferredUl).toBe(12345); expect(s).toEqual(before);
    expect(result.state.apparatus[0]!.contents.volumeUl).toBe(187655); expect(result.state.apparatus[1]!.contents.volumeUl).toBe(12345);
    expect(result.state.ledger).toBe(s.ledger); expect(result.state.apparatus[2]).toBe(s.apparatus[2]);
    const identities = (state: LabState) => state.apparatus.map(a => ({ id: a.id, definitionId: a.definitionId,
      position: a.position, orientation: a.orientation, cap: a.cap }));
    expect(identities(result.state)).toEqual(identities(s));
    // A cancelled preview is discarded: the committed reference is still byte-for-byte unchanged.
    expect(JSON.stringify(s)).toBe(JSON.stringify(before));
  });
  it('clips at available source volume and receiver capacity without spilling', () => {
    const a = move(initial(), 0, 2, 50000); expect(a.ok && a.transferredUl).toBe(25000);
    const b = move(initial(), 0, 1, 500000); expect(b.ok && b.transferredUl).toBe(200000);
    expect(validLabState(config, a.state)).toBe(true); expect(validLabState(config, b.state)).toBe(true);
    expect(move(a.state, 0, 2, 1)).toMatchObject({ ok: false, reason: 'full-receiver', state: a.state });
    expect(move(b.state, 0, 2, 1)).toMatchObject({ ok: false, reason: 'empty-source', state: b.state });
  });
  it('rejects closed sources/receivers, self transfers, foreign IDs and unsupported operations atomically', () => {
    const s = initial();
    const attempts = [move(s, 0, 0, 1), move(initialLabState(config), 0, 1, 1), move(initialLabState(config), 1, 0, 1),
      move(s, 0, 3, 1), move(s, 1, 2, 1, 'dispense'), move(s, 0, 2, 1, 'aspirate'),
      transferWater(config, s, { sourceId: crypto.randomUUID(), destinationId: s.apparatus[1]!.id, requestedUl: 1, operation: 'pour' })];
    for (const r of attempts) { expect(r.ok).toBe(false); expect(r.state.apparatus[1]!.contents.volumeUl).toBe(0); }
    for (const n of [0, -1, .1, Infinity, NaN, Number.MAX_SAFE_INTEGER]) expect(move(s, 0, 1, n).state).toBe(s);
    expect(transferWater(config, s, null).state).toBe(s);
    expect(move({ ...s, ledger: { ...s.ledger, inputUl: 1 } }, 0, 1, 1)).toMatchObject({ ok: false, reason: 'invalid-state' });
  });
  it('aspirates and dispenses the same water through the dropper', () => {
    let s = initial(); const a = move(s, 0, 3, 3000, 'aspirate'); expect(a.ok && a.transferredUl).toBe(2000); s = a.state;
    const b = move(s, 3, 2, 137, 'dispense'); expect(b.ok && b.transferredUl).toBe(137);
    expect(b.state.apparatus[3]!.contents.volumeUl).toBe(1863); expect(validLabState(config, b.state)).toBe(true);
  });
  it('preserves every microlitre through 2000 small transfers and deterministic random sequences', () => {
    let s = initial(); for (let i = 0; i < 2000; i++) s = move(s, 0, 1, 1).state;
    expect(s.apparatus[1]!.contents.volumeUl).toBe(2000);
    function run() {
      let state = initial(), seed = 1024;
      const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
      for (let i = 0; i < 2500; i++) {
        const from = random() % 4, to = random() % 4, amount = random() % 30000 + 1;
        const op = from === 3 ? 'dispense' : to === 3 ? 'aspirate' : 'pour';
        const before = JSON.stringify(state), r = move(state, from, to, amount, op);
        expect(JSON.stringify(state)).toBe(before); state = r.state;
        expect(validLabState(config, state)).toBe(true);
        expect(state.apparatus.reduce((n, a) => n + a.contents.volumeUl, state.ledger.wasteUl)).toBe(state.ledger.inputUl);
      } return state;
    }
    expect(run()).toEqual(run());
  });
});
