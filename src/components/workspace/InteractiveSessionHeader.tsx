import { useNavigate } from 'react-router-dom';
import useDrawing from '../../store/useDrawing';
import { useClassroom } from '../../store/useClassroom';

export default function InteractiveSessionHeader({ focused, onFocus }: { focused: boolean; onFocus: () => void }) {
  const { lesson, saveStatus, isInteracting, mode } = useDrawing();
  const { lessonLaunch, restored, selectedClass, selectedSubject } = useClassroom();
  const subjectId = lessonLaunch?.definition.subjectId ?? restored?.snapshot.identity.context.subjectId;
  const lab = lesson?.version.activities.some(a => a.kind === 'chemistry-lab');
  const navigate = useNavigate();
  return <header className="interactive-session-header">
    {!focused && <button className="workspace-button" disabled={isInteracting} onClick={() => navigate(lab ? '/' : subjectId ? '/catalog?parent=' + subjectId : '/catalog')}>{lab ? '← Home' : '← Classroom'}</button>}
    <div><span className="interactive-kicker">{focused ? 'FOCUS' : lab ? 'MEERKATS / DEVELOPMENT LAB' : `MEERKATS / ${selectedClass.replace(/^Standard X$/, 'Standard 10')} · ${selectedSubject.split(' · ')[0]}`}</span><h1>{lab ? 'Chemistry Laboratory' : lesson?.version.title} <small>· {mode === 'explore' ? 'Explore' : mode === 'annotate' ? 'Annotate' : 'Whiteboard'}</small></h1></div>
    {!focused && <span role="status" aria-live="polite" className="interactive-save">{lab && isInteracting ? 'Preview · release to save' : saveStatus}</span>}
    <button className="workspace-button" disabled={isInteracting} aria-pressed={focused} onClick={onFocus}>{focused ? 'Leave focus' : 'Focus'}</button>
  </header>;
}
