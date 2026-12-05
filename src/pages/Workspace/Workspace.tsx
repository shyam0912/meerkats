import { useNavigate, useSearchParams } from "react-router-dom";
import { useEffect, useState } from "react";
import SessionHeader from "../../components/workspace/SessionHeader";
import TeachingSurface from "../../components/workspace/TeachingSurface";
import TeacherControls from "../../components/workspace/TeacherControls";
import useDrawing from "../../store/useDrawing";
import { useClassroom } from "../../store/useClassroom";
import InteractiveSessionHeader from '../../components/workspace/InteractiveSessionHeader';
import '../../styles/v2-foundation.css';
import './interactive-workspace.css';
import WhiteboardPro from '../../components/whiteboard/WhiteboardPro';

export default function Workspace() {
  const navigate = useNavigate();
  const { selection, setSelection, activatePersistence, storageChecked, lesson, isInteracting } = useDrawing();
  const continuous = lesson?.version.activities.some(a => a.kind === 'chemistry-lab' || a.kind === 'fraction-board' || a.kind === 'plant-builder' || a.kind === 'thin-lens' || a.kind === 'counting-board');
  const [activityControlsHost, setActivityControlsHost] = useState<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const leave = (event: KeyboardEvent) => { if (event.key === 'Escape' && !isInteracting && !document.querySelector('dialog[open]')) setFocused(false); };
    window.addEventListener('keydown', leave); return () => window.removeEventListener('keydown', leave);
  }, [isInteracting]);
  const { sessionId, selectedClass, selectedSubject } = useClassroom();
  const [params, setParams] = useSearchParams();
  useEffect(() => { activatePersistence(); }, [activatePersistence]);
  useEffect(() => {
    const requested = params.get('session');
    if (requested && requested !== sessionId) {
      // Browser Back/Forward can reopen another saved URL inside the SPA.
      // Re-enter validated startup recovery rather than relabelling the current board.
      window.location.reload();
    } else if (!requested) setParams({ session: sessionId }, { replace: true });
  }, [params, setParams, sessionId]);
  if (params.get('session') && params.get('session') !== sessionId)
    return <main className="p-10" role="status">Opening teaching session…</main>;
  if (!storageChecked) return <main className="p-10" role="status">Preparing teaching session…</main>;
  if (!lesson && !selectedClass && !selectedSubject) return <WhiteboardPro />;
  return <div className={`teacher-workspace${continuous ? ' mk-v2 interactive-workspace' : ''}${focused ? ' is-focused' : ''}`}>
    {continuous ? <InteractiveSessionHeader focused={focused} onFocus={() => setFocused(value => !value)} /> : <SessionHeader onBack={() => navigate("/")} />}
    <TeachingSurface activityControlsHost={activityControlsHost} selection={selection} onSelect={setSelection} />
    <TeacherControls controlsRef={setActivityControlsHost} />
  </div>;
}
