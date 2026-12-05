import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useClassroom } from '../store/useClassroom';
import { workbenchVersion } from '../../contracts/lab-workbench-content';
export default function LabEntry() {
  const started=useRef(false),navigate=useNavigate(),{launchLab}=useClassroom();
  useEffect(()=>{if(started.current)return;started.current=true;navigate(launchLab(workbenchVersion),{replace:true});},[launchLab,navigate]);
  return <main role="status">Preparing your device-local laboratory…</main>;
}
