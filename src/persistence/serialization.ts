import { z } from 'zod';
import { documentSchema, documentV1Schema, migrateWhiteboard, sessionSchema, type SerializedV1 } from '../../contracts';
import { boardPayload, type WhiteboardState } from '../drawing/whiteboard';
import type { DrawingDocument, DocumentState } from '../drawing/document';
import type { DrawingSession } from '../drawing/session';
import { DEMO_SCENE_ID } from '../drawing/scene';
import { annotationKey, isDeviceLocalExperience, lessonSessionSchema } from '../../contracts/lesson';

export const snapshotSchema = z.strictObject({
  schemaVersion: z.literal(1), identity: sessionSchema,
  mode: z.enum(['whiteboard', 'explore', 'annotate']),
  selection: z.enum(['circle', 'triangle', 'square']).nullable(),
  whiteboard: documentSchema,
  annotations: z.record(z.string(), documentV1Schema),
  lesson: lessonSessionSchema.optional(),
}).superRefine((snapshot, ctx) => {
  if (isDeviceLocalExperience(snapshot.lesson?.version) && (snapshot.identity.context.classId !== null || snapshot.identity.context.subjectId !== null || snapshot.identity.context.classLabel !== '' || snapshot.identity.context.subjectLabel !== ''))
    ctx.addIssue({ code: 'custom', message: 'Standalone lab cannot carry classroom associations' });
  const docs = [snapshot.whiteboard, ...Object.values(snapshot.annotations)];
  if (docs.some(d => d.owner.sessionId !== snapshot.identity.id || d.owner.classId !== snapshot.identity.context.classId || d.owner.subjectId !== snapshot.identity.context.subjectId) ||
      new Set(docs.map(d => d.id)).size !== docs.length || snapshot.whiteboard.owner.target.kind !== 'whiteboard' ||
      Object.entries(snapshot.annotations).some(([key, d]) => d.owner.target.kind !== 'annotation' || annotationKey(d.owner.target) !== key))
    ctx.addIssue({ code: 'custom', message: 'Invalid session document ownership or scene' });
  const expected = snapshot.lesson ? snapshot.lesson.version.activities.map(a => annotationKey({ lessonVersionId: snapshot.lesson!.version.id, activityId: a.id, sceneId: a.sceneId })) : [DEMO_SCENE_ID];
  if (snapshot.identity.lessonVersionId !== snapshot.lesson?.version.id || expected.length !== Object.keys(snapshot.annotations).length || expected.some(key => !snapshot.annotations[key]))
    ctx.addIssue({ code: 'custom', message: 'Invalid pinned lesson annotations' });
});
export type SessionSnapshot = z.infer<typeof snapshotSchema>;
export function serializeDocument(document: DrawingDocument): SerializedV1 {
  const { revision, ...rest } = document;
  return documentV1Schema.parse({ ...rest, localRevision: revision });
}
export function deserializeDocument(value: unknown): DocumentState {
  const { localRevision, ...document } = documentV1Schema.parse(value);
  return { document: { ...document, revision: localRevision }, past: [], future: [] };
}
export function serializeSession(session: DrawingSession, identity: SessionSnapshot['identity'], selection: SessionSnapshot['selection']): SessionSnapshot {
  return snapshotSchema.parse({ schemaVersion: 1, identity, selection, mode: session.mode, ...(session.lesson ? { lesson: session.lesson } : {}),
    whiteboard: boardPayload(session.whiteboard.document),
    annotations: Object.fromEntries(Object.entries(session.annotations).map(([key, state]) => [key, serializeDocument(state.document)])),
  });
}
export function deserializeSession(value: unknown): DrawingSession {
  const snapshot = snapshotSchema.parse(value);
  const { localRevision, ...board } = migrateWhiteboard(snapshot.whiteboard);
  const whiteboard: WhiteboardState = { document: { ...board, revision: localRevision }, histories: {} };
  return { mode: snapshot.mode, ...(snapshot.lesson ? { lesson: snapshot.lesson } : {}), whiteboard,
    annotations: Object.fromEntries(Object.entries(snapshot.annotations).map(([key, document]) => [key, deserializeDocument(document)])),
  };
}
