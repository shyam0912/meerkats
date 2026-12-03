import { lessonVersionSchema, isDeviceLocalExperience, type LessonVersion } from '../../contracts/lesson';
import { sessionSchema, type SessionIdentity } from '../../contracts';

export interface LabLaunch { version: LessonVersion; identity: SessionIdentity; url: string }
/** No catalog/class/chapter is fabricated. The local marker also prevents an API
 * fallback when the URL is opened in a browser without this device-local record. */
export function prepareLabLaunch(value: unknown, sessionId: string = crypto.randomUUID()): LabLaunch {
  const version = lessonVersionSchema.parse(value);
  if (!isDeviceLocalExperience(version)) throw new Error('Expected a device-local laboratory experience');
  const identity = sessionSchema.parse({ id: sessionId, lessonVersionId: version.id,
    context: { classId: null, subjectId: null, classLabel: '', subjectLabel: '' } });
  return { version, identity, url: `/workspace?session=${identity.id}&local=lab` };
}
