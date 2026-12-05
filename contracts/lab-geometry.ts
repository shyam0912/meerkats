/** Original SVG geometry in logical scene units. Cavities model constant-depth
 * extrusions: capacity is proportional to polygon area, not glass wall thickness.
 * Curves use bounded polygon approximations shared by rendering and hit testing. */
export type LabPoint = Readonly<{ x: number; y: number }>;
export const equipmentV2Ids = ['water-bottle-250-v2', 'beaker-250-v2', 'test-tube-25-v2', 'dropper-2-v2'] as const;
export type EquipmentIdV2 = typeof equipmentV2Ids[number];
export type VesselGeometry = Readonly<{
  width: number; height: number; pivot: LabPoint; mouth: LabPoint; grip: LabPoint;
  liquidRegion: readonly LabPoint[]; body: readonly LabPoint[]; hitPadding: number;
  capAttachment: LabPoint | null; bulb: Readonly<{ centre: LabPoint; rx: number; ry: number }> | null;
}>;
const p = (x: number, y: number): LabPoint => Object.freeze({ x, y });
const polygon = (points: number[][]) => Object.freeze(points.map(([x, y]) => p(x!, y!)));
function geometry(width: number, height: number, body: number[][], cavity: number[][],
  mouth: LabPoint, capAttachment: LabPoint | null = null, bulb: VesselGeometry['bulb'] = null): VesselGeometry {
  return Object.freeze({ width, height, pivot: p(width / 2, height / 2), mouth,
    grip: p(width / 2, height * .55), body: polygon(body), liquidRegion: polygon(cavity), hitPadding: 24,
    capAttachment, bulb: bulb && Object.freeze(bulb) });
}
export const v2Geometry: Readonly<Record<EquipmentIdV2, VesselGeometry>> = Object.freeze({
  'water-bottle-250-v2': geometry(100, 180,
    [[34,0],[66,0],[66,34],[91,53],[98,68],[98,165],[90,179],[10,179],[2,165],[2,68],[9,53],[34,34]],
    [[40,5],[60,5],[60,38],[85,58],[91,70],[91,162],[85,171],[15,171],[9,162],[9,70],[15,58],[40,38]], p(50,5), p(50,4)),
  'beaker-250-v2': geometry(140,150,
    [[4,3],[119,3],[139,0],[130,17],[127,137],[119,149],[17,149],[9,138]],
    [[13,9],[119,9],[130,5],[122,19],[119,133],[113,141],[23,141],[17,134]], p(130,5)),
  'test-tube-25-v2': geometry(42,170,
    [[1,0],[41,0],[39,145],[37,155],[31,165],[21,170],[11,165],[5,155],[3,145]],
    [[8,6],[34,6],[32,143],[30,151],[26,158],[21,161],[16,158],[12,151],[10,143]], p(21,6)),
  'dropper-2-v2': geometry(54,190,
    [[13,0],[41,0],[52,12],[54,34],[48,54],[37,62],[35,160],[29,186],[27,190],[25,186],[19,160],[17,62],[6,54],[0,34],[2,12]],
    [[23,64],[31,64],[30,157],[27,184],[24,157]], p(27,190), null,
    { centre: p(27,29), rx: 25, ry: 29 }),
});
export function polygonArea(points: readonly LabPoint[]): number {
  return Math.abs(points.reduce((sum, a, i) => { const b = points[(i + 1) % points.length]!; return sum + a.x * b.y - b.x * a.y; }, 0)) / 2;
}
export function belowSurface(points: readonly LabPoint[], y: number): LabPoint[] {
  const result: LabPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!, b = points[(i + 1) % points.length]!, ai = a.y >= y, bi = b.y >= y;
    if (ai) result.push(a);
    if (ai !== bi) { const t = (y - a.y) / (b.y - a.y); result.push({ x: a.x + t * (b.x - a.x), y }); }
  }
  return result;
}
export function transformedPoint(point: LabPoint, pivot: LabPoint, position: LabPoint, degrees: number): LabPoint {
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return { x: position.x + (point.x - pivot.x) * c - (point.y - pivot.y) * s,
    y: position.y + (point.x - pivot.x) * s + (point.y - pivot.y) * c };
}
export function liquidFill(cavity: readonly LabPoint[], fraction: number): { polygon: LabPoint[]; surfaceY: number } {
  let low = Math.min(...cavity.map(p => p.y)), high = Math.max(...cavity.map(p => p.y));
  if (fraction <= 0) return { polygon: [], surfaceY: high };
  if (fraction >= 1) return { polygon: [...cavity], surfaceY: low };
  const target = polygonArea(cavity) * fraction;
  for (let i = 0; i < 40; i++) { const middle = (low + high) / 2;
    if (polygonArea(belowSurface(cavity, middle)) > target) low = middle; else high = middle;
  }
  const surfaceY = (low + high) / 2;
  return { polygon: belowSurface(cavity, surfaceY), surfaceY };
}
export function insidePolygon(point: LabPoint, polygon: readonly LabPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!, b = polygon[j]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
