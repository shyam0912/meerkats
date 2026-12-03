import { lessonVersionSchema } from './lesson.js';
import { equipmentDefinitionIds, type LabConfig } from './lab.js';

// Private development definition only: no curriculum/catalog registration or Home link.
export const LAB = {
  experience: 'a0000000-0000-4000-8000-000000000001', version: 'a0000000-0000-4000-8000-000000000002',
  activity: 'a0000000-0000-4000-8000-000000000003', scene: 'a0000000-0000-4000-8000-000000000004',
} as const;
export const waterLabConfig: LabConfig = {
  model: 'water-transfer-v1', persistence: 'device-local', allowedDefinitions: [...equipmentDefinitionIds],
  initialApparatus: equipmentDefinitionIds.map((definitionId, i) => ({
    id: `a1000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, definitionId,
    position: { x: 200 + i * 240, y: 350 }, orientation: 0,
    cap: i === 0 ? 'closed' : 'none', contents: { material: 'water', volumeUl: i === 0 ? 200_000 : 0 },
  })),
};
// LessonVersion is the existing technical pin/envelope, not a class or chapter claim.
export const waterLabVersion = lessonVersionSchema.parse({
  id: LAB.version, lessonId: LAB.experience, schemaVersion: 1, version: 1,
  title: 'Free World Chemistry Laboratory', status: 'published',
  objectives: ['Explore apparatus and conserve water through manual transfers.'],
  provenance: { sourceType: 'original-demo', sourceTitle: 'Original Meerkats Demo Concept', edition: null, pages: [],
    reviewStatus: 'teacher-review-pending', note: 'Original Demo Concept — Preview / Teacher Review Pending. Water-only apparatus model; no curriculum association or chemical predictions.' },
  assetIds: [], activities: [{ id: LAB.activity, sceneId: LAB.scene, kind: 'chemistry-lab', title: 'Water workbench',
    annotationPolicy: 'ink', guidance: 'Explore apparatus freely. Water-only preview.', config: waterLabConfig }],
});
