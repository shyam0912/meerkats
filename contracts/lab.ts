import { z } from 'zod';
import { equipmentV2Ids, v2Geometry, type VesselGeometry } from './lab-geometry.js';

export const MAX_LAB_APPARATUS = 12;
export const MAX_LAB_STATE_BYTES = 128 * 1024;
export const MAX_LAB_WATER_UL = 1_000_000_000;
const volume = z.number().int().min(0).max(MAX_LAB_WATER_UL);
export const equipmentDefinitionIds = ['water-bottle-250-v1', 'beaker-250-v1', 'test-tube-25-v1', 'dropper-2-v1'] as const;
export const supportedEquipmentIds = [...equipmentDefinitionIds, ...equipmentV2Ids] as const;
type Point = Readonly<{ x: number; y: number }>;
type EquipmentDefinition = Readonly<{
  id: typeof supportedEquipmentIds[number]; capacityUl: number; hasCap: boolean;
  operations: readonly ('pour' | 'receive' | 'aspirate' | 'dispense')[];
  geometry: Readonly<{ width: number; height: number; pivot: Point; mouth: Point; grip: Point;
    liquidRegion: readonly Point[]; hitPadding: number; body?: VesselGeometry['body']; capAttachment?: VesselGeometry['capAttachment']; bulb?: VesselGeometry['bulb'] }>;
}>;
// Logical scene units, not physical dimensions. Versioned geometry is an interaction
// foundation; calibrated tilt/meniscus rendering belongs to CHEM-1B.
function definition(id: EquipmentDefinition['id'], capacityUl: number, hasCap: boolean,
  operations: EquipmentDefinition['operations'], width: number, height: number): EquipmentDefinition {
  const point = (x: number, y: number) => Object.freeze({ x, y });
  return Object.freeze({ id, capacityUl, hasCap, operations: Object.freeze([...operations]),
    geometry: Object.freeze({ width, height, pivot: point(width / 2, height / 2), mouth: point(width / 2, 0),
      grip: point(width / 2, height / 2), hitPadding: 12,
      liquidRegion: Object.freeze([point(8, 16), point(width - 8, 16), point(width - 8, height - 8), point(8, height - 8)]) }) });
}
function definitionV2(id: typeof equipmentV2Ids[number]): EquipmentDefinition {
  return Object.freeze({ id, capacityUl: id === 'dropper-2-v2' ? 2_000 : id === 'test-tube-25-v2' ? 25_000 : 250_000,
    hasCap: id === 'water-bottle-250-v2',
    operations: Object.freeze(id === 'dropper-2-v2' ? ['aspirate', 'dispense'] as const : ['pour', 'receive'] as const), geometry: v2Geometry[id] });
}
export const equipmentDefinitions: Readonly<Record<EquipmentDefinition['id'], EquipmentDefinition>> = Object.freeze({
  'water-bottle-250-v1': definition('water-bottle-250-v1', 250_000, true, ['pour', 'receive'], 100, 180),
  'beaker-250-v1': definition('beaker-250-v1', 250_000, false, ['pour', 'receive'], 140, 150),
  'test-tube-25-v1': definition('test-tube-25-v1', 25_000, false, ['pour', 'receive'], 42, 170),
  'dropper-2-v1': definition('dropper-2-v1', 2_000, false, ['aspirate', 'dispense'], 32, 140),
  'water-bottle-250-v2': definitionV2('water-bottle-250-v2'),
  'beaker-250-v2': definitionV2('beaker-250-v2'),
  'test-tube-25-v2': definitionV2('test-tube-25-v2'),
  'dropper-2-v2': definitionV2('dropper-2-v2'),
});
const apparatusSchema = z.strictObject({
  id: z.uuid(), definitionId: z.enum(supportedEquipmentIds),
  position: z.strictObject({ x: z.number().finite().min(0).max(1200), y: z.number().finite().min(0).max(675) }),
  orientation: z.number().finite().min(-180).max(180),
  cap: z.enum(['open', 'closed', 'none']),
  contents: z.strictObject({ material: z.literal('water'), volumeUl: volume }),
});
export type LabApparatus = z.infer<typeof apparatusSchema>;
/** Position is the pivot in the fixed 1200 x 675 scene. All body corners stay on board. */
export function apparatusWithinBounds(a: LabApparatus): boolean {
  const { width, height, pivot } = equipmentDefinitions[a.definitionId].geometry;
  const angle = a.orientation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  return [[0, 0], [width, 0], [width, height], [0, height]].every(([x, y]) => {
    const px = a.position.x + (x! - pivot.x) * c - (y! - pivot.y) * s;
    const py = a.position.y + (x! - pivot.x) * s + (y! - pivot.y) * c;
    return px >= -1e-9 && px <= 1200 + 1e-9 && py >= -1e-9 && py <= 675 + 1e-9;
  });
}
const apparatusList = z.array(apparatusSchema).max(MAX_LAB_APPARATUS).superRefine((items, ctx) => {
  if (new Set(items.map(a => a.id)).size !== items.length)
    ctx.addIssue({ code: 'custom', message: 'Duplicate apparatus identity' });
  for (const a of items) {
    const d = equipmentDefinitions[a.definitionId];
    if (a.contents.volumeUl > d.capacityUl || (d.hasCap ? a.cap === 'none' : a.cap !== 'none') || !apparatusWithinBounds(a))
      ctx.addIssue({ code: 'custom', message: 'Invalid apparatus capacity, cap or geometry' });
  }
});
export const labConfigSchema = z.strictObject({
  model: z.literal('water-transfer-v1'), persistence: z.literal('device-local'),
  allowedDefinitions: z.array(z.enum(supportedEquipmentIds)).min(1).max(4)
    .refine(ids => new Set(ids).size === ids.length),
  initialApparatus: apparatusList,
}).superRefine((config, ctx) => {
  if (config.initialApparatus.some(a => !config.allowedDefinitions.includes(a.definitionId)))
    ctx.addIssue({ code: 'custom', message: 'Initial apparatus not allowed by configuration' });
});
export const labStateSchema = z.strictObject({
  kind: z.literal('chemistry-lab'), schemaVersion: z.literal(1), model: z.literal('water-transfer-v1'),
  apparatus: apparatusList, language: z.enum(['en', 'ml']),
  ledger: z.strictObject({ material: z.literal('water'), inputUl: volume, wasteUl: volume }),
}).superRefine((state, ctx) => {
  if (state.ledger.inputUl !== state.ledger.wasteUl + state.apparatus.reduce((n, a) => n + a.contents.volumeUl, 0))
    ctx.addIssue({ code: 'custom', message: 'Water ledger does not balance' });
  if (new TextEncoder().encode(JSON.stringify(state)).byteLength > MAX_LAB_STATE_BYTES)
    ctx.addIssue({ code: 'custom', message: 'Lab state exceeds capacity' });
});
export type LabConfig = z.infer<typeof labConfigSchema>;
export type LabState = z.infer<typeof labStateSchema>;
export function initialLabState(config: LabConfig): LabState {
  const parsed = labConfigSchema.parse(config);
  return labStateSchema.parse({ kind: 'chemistry-lab', schemaVersion: 1, model: parsed.model,
    apparatus: parsed.initialApparatus, language: 'en',
    ledger: { material: 'water', inputUl: parsed.initialApparatus.reduce((n, a) => n + a.contents.volumeUl, 0), wasteUl: 0 } });
}
export function validLabState(config: LabConfig, value: unknown): value is LabState {
  const definition = labConfigSchema.safeParse(config), state = labStateSchema.safeParse(value);
  return definition.success && state.success && state.data.apparatus.every(a => definition.data.allowedDefinitions.includes(a.definitionId)) &&
    // Initial identities may be removed/reintroduced, but never repurposed as another apparatus.
    state.data.apparatus.every(a => !definition.data.initialApparatus.some(seed => seed.id === a.id && seed.definitionId !== a.definitionId));
}
const transferSchema = z.strictObject({
  sourceId: z.uuid(), destinationId: z.uuid(), requestedUl: volume.refine(n => n > 0),
  operation: z.enum(['pour', 'aspirate', 'dispense']),
});
export type WaterTransfer = z.infer<typeof transferSchema>;
export type TransferResult = { ok: true; state: LabState; transferredUl: number } |
  { ok: false; state: LabState; reason: 'invalid-state' | 'invalid-operation' | 'same-container' | 'unknown-container' | 'closed-container' | 'empty-source' | 'full-receiver' };
/** Pure domain operation. The later pointer controller supplies a geometrically valid
 * request, previews this result, and commits it once on release (or discards on cancel).
 * No frame clock, random IDs, mutations, spilling, rounding or chemical predictions. */
export function transferWater(config: LabConfig, state: LabState, input: unknown): TransferResult {
  const reject = (reason: Extract<TransferResult, { ok: false }>['reason']): TransferResult => ({ ok: false, state, reason });
  if (!validLabState(config, state)) return reject('invalid-state');
  const request = transferSchema.safeParse(input);
  if (!request.success) return reject('invalid-operation');
  const { sourceId, destinationId, requestedUl, operation } = request.data;
  if (sourceId === destinationId) return reject('same-container');
  const source = state.apparatus.find(a => a.id === sourceId), dest = state.apparatus.find(a => a.id === destinationId);
  if (!source || !dest) return reject('unknown-container');
  const from = equipmentDefinitions[source.definitionId], to = equipmentDefinitions[dest.definitionId];
  if (source.cap === 'closed' || dest.cap === 'closed') return reject('closed-container');
  const supported = operation === 'aspirate' ? from.operations.includes('pour') && to.operations.includes('aspirate') :
    from.operations.includes(operation) && to.operations.includes('receive');
  if (!supported) return reject('invalid-operation');
  if (source.contents.volumeUl === 0) return reject('empty-source');
  const space = to.capacityUl - dest.contents.volumeUl;
  if (space === 0) return reject('full-receiver');
  const transferredUl = Math.min(requestedUl, source.contents.volumeUl, space);
  const next: LabState = { ...state, apparatus: state.apparatus.map(a => a.id === sourceId || a.id === destinationId
    ? { ...a, contents: { ...a.contents, volumeUl: a.contents.volumeUl + (a.id === sourceId ? -transferredUl : transferredUl) } } : a) };
  return { ok: true, state: next, transferredUl };
}
