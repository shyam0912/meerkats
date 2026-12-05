import { lessonVersionSchema } from './lesson.js';
import { equipmentV2Ids } from './lab-geometry.js';
import type { LabConfig } from './lab.js';
export const WORKBENCH = {
  experience: 'a0000000-0000-4000-8000-000000000001', version: 'a0000000-0000-4000-8000-000000000012',
  activity: 'a0000000-0000-4000-8000-000000000013', scene: 'a0000000-0000-4000-8000-000000000014',
} as const;
export const workbenchConfig: LabConfig = {
  model: 'water-transfer-v1', persistence: 'device-local', allowedDefinitions: [...equipmentV2Ids], initialApparatus: [],
};
// New technical pin; never rewrites CHEM-1A's original version/configuration.
export const workbenchVersion = lessonVersionSchema.parse({
  id: WORKBENCH.version, lessonId: WORKBENCH.experience, schemaVersion: 1, version: 2,
  title: 'Free World Chemistry Laboratory', status: 'published',
  objectives: ['Explore apparatus and conserve water through manual transfers.'],
  provenance: { sourceType: 'original-demo', sourceTitle: 'Original Meerkats Demo Concept', edition: null, pages: [],
    reviewStatus: 'teacher-review-pending', note: 'Original Demo Concept — Preview / Teacher Review Pending. Water-only geometry approximation; no chemical predictions.' },
  assetIds: [], activities: [{ id: WORKBENCH.activity, sceneId: WORKBENCH.scene, kind: 'chemistry-lab', title: 'Water workbench',
    annotationPolicy: 'ink', guidance: 'Collect equipment, position it freely, and hold a tilt to pour.', config: workbenchConfig }],
});
