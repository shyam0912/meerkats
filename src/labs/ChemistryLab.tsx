import { useCallback, useEffect, useId, useRef, useState, type PointerEvent as ReactPointer, type KeyboardEvent as ReactKey } from 'react';
import { createPortal } from 'react-dom';
import type { ActivityProps } from '../activities/registry';
import { equipmentDefinitions, validLabState, type LabConfig, type LabState, type LabApparatus } from '../../contracts/lab';
import { equipmentV2Ids, type EquipmentIdV2, type LabPoint } from '../../contracts/lab-geometry';
import { alignment, apparatusNames, collect, mouthFor, pose, returnEquipment, transferStep, world, polygonPath, type Alignment } from './workbench';
import ApparatusArtwork from './ApparatusArtwork';
import useDrawing from '../store/useDrawing';
import ConfirmDialog from '../components/common/ConfirmDialog';
import './laboratory.css';

type Kind='move'|'rotate'|'collect'|'bulb'|'left'|'right'|'keyboard';
type Gesture={initial:LabState;working:LabState;id:string;kind:Kind;pointer:number;target:Element;rect:DOMRect;
  start:LabPoint;origin:LabPoint;angle:number;pointerAngle:number;moved:boolean;last:number;remainder:number;commit:(s:LabState)=>void;definition?:EquipmentIdV2};
function LabScene({config,state,onChange,enabled,controlsHost}:{config:LabConfig;state:LabState;onChange:(s:LabState)=>void;enabled:boolean;controlsHost?:HTMLDivElement|null}) {
  const {setInteracting}=useDrawing(),svg=useRef<SVGSVGElement>(null),gesture=useRef<Gesture|null>(null),timer=useRef<ReturnType<typeof setInterval>|null>(null);
  const [draft,setDraft]=useState<LabState|null>(null),[selected,setSelected]=useState<string|null>(null),[stream,setStream]=useState<Alignment|null>(null);
  const [tray,setTray]=useState(false),[options,setOptions]=useState(false),[armed,setArmed]=useState<EquipmentIdV2|null>(null),[tapMove,setTapMove]=useState(false);
  const [trayDragging,setTrayDragging]=useState(false);
  const [message,setMessage]=useState('Collect equipment. Drag to move; use the round handle to tilt.'),[confirm,setConfirm]=useState(false),[scale,setScale]=useState(1);
  const trayRoot=useRef<HTMLDivElement>(null),equipmentButton=useRef<HTMLButtonElement>(null),prefix=useId().replace(/:/g,'');
  const finish=useCallback((commit:boolean)=>{
    const g=gesture.current;gesture.current=null;if(timer.current)clearInterval(timer.current);timer.current=null;
    if(g&&g.pointer>=0&&g.target.hasPointerCapture(g.pointer))g.target.releasePointerCapture(g.pointer);
    setDraft(null);setStream(null);setTrayDragging(false);setInteracting(false);
    if(g&&commit&&g.working!==g.initial)g.commit(g.working);
    if(g&&!commit){if(!g.initial.apparatus.some(a=>a.id===g.id))setSelected(null);setMessage('Cancelled. Committed apparatus and water are unchanged.');}
  },[setInteracting]);
  useEffect(()=>{
    const abort=()=>finish(false),key=(e:globalThis.KeyboardEvent)=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]')){abort();setTray(false);setOptions(false);setArmed(null);setTapMove(false);}};
    const observer=new ResizeObserver(()=>{const rect=svg.current?.getBoundingClientRect();if(!rect)return;setScale(rect.width/1200);
      if(gesture.current&&Math.abs(gesture.current.rect.width-rect.width)>.1)abort();});
    if(svg.current)observer.observe(svg.current);
    window.addEventListener('keydown',key);window.addEventListener('blur',abort);window.addEventListener('resize',abort);document.addEventListener('visibilitychange',abort);
    return()=>{abort();observer.disconnect();window.removeEventListener('keydown',key);window.removeEventListener('blur',abort);window.removeEventListener('resize',abort);document.removeEventListener('visibilitychange',abort);};
  },[finish]);
  useEffect(()=>{if(!tray&&!options)return;const outside=(e:globalThis.PointerEvent)=>{if(!gesture.current&&!trayRoot.current?.contains(e.target as Node)){setTray(false);setOptions(false);}};
    document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);},[tray,options]);
  const current=draft??state,active=current.apparatus.find(a=>a.id===selected),radius=28/Math.max(.4,scale);
  const point=(x:number,y:number,rect:DOMRect):LabPoint=>({x:(x-rect.left)*1200/rect.width,y:(y-rect.top)*675/rect.height});
  function tick(){const g=gesture.current;if(!g)return;const now=Math.floor(performance.now()),elapsed=Math.max(0,now-g.last);g.last=now;
    if(g.kind==='left'||g.kind==='right'){const a=g.working.apparatus.find(a=>a.id===g.id)!;g.working=pose(g.working,g.id,a.position,a.orientation+(g.kind==='left'?-1:1)*Math.min(100,elapsed)*.06);}
    const attended=g.kind==='bulb'||g.kind==='left'||g.kind==='right'||g.kind==='keyboard'||g.moved&&g.kind!=='collect';
    const step=attended?transferStep(config,g.working,g.id,g.kind==='bulb',elapsed,g.remainder):{state:g.working,stream:null,remainder:0};g.working=step.state;g.remainder=step.remainder;
    setStream(step.stream);setDraft(g.working);
  }
  function begin(target:Element,pointer:number,kind:Kind,id:string,client:LabPoint,definition?:EquipmentIdV2){
    if(!enabled||gesture.current||confirm)return;
    const rect=svg.current!.getBoundingClientRect(),p=point(client.x,client.y,rect);
    let working=state;
    if(definition){working=collect(config,state,definition,{x:600,y:350},id);if(working===state){setMessage('The bench holds up to 12 apparatus. Return one before collecting another.');return;}}
    const a=working.apparatus.find(a=>a.id===id);if(!a)return;
    gesture.current={initial:state,working,id,kind,pointer,target,rect,start:p,origin:a.position,angle:a.orientation,
      pointerAngle:Math.atan2(p.y-a.position.y,p.x-a.position.x)*180/Math.PI,moved:false,last:Math.floor(performance.now()),remainder:0,commit:onChange,definition};
    setSelected(id);setDraft(working);setInteracting(true);setArmed(null);setTapMove(false);setOptions(false);
    if(pointer>=0)target.setPointerCapture(pointer);
    timer.current=setInterval(tick,25);
  }
  function start(e:ReactPointer<Element>,kind:Kind,id:string,definition?:EquipmentIdV2){
    if(!enabled||!e.isPrimary||e.button!==0||gesture.current)return;e.preventDefault();e.stopPropagation();
    (e.currentTarget as HTMLElement).focus?.();begin(e.currentTarget,e.pointerId,kind,id,{x:e.clientX,y:e.clientY},definition);
  }
  function move(e:ReactPointer<Element>,released=false){const g=gesture.current;if(!g||g.pointer!==e.pointerId)return;
    if(!released&&e.pointerType==='mouse'&&e.buttons===0){finish(false);return;}
    const p=point(e.clientX,e.clientY,g.rect);if(Math.hypot(p.x-g.start.x,p.y-g.start.y)*scale<4&&!g.moved)return;g.moved=true;
    if(g.kind==='move')g.working=pose(g.working,g.id,{x:g.origin.x+p.x-g.start.x,y:g.origin.y+p.y-g.start.y},g.angle);
    if(g.kind==='collect'){setTrayDragging(true);g.working=pose(g.working,g.id,p,0);}
    if(g.kind==='rotate')g.working=pose(g.working,g.id,g.origin,g.angle+Math.atan2(p.y-g.origin.y,p.x-g.origin.x)*180/Math.PI-g.pointerAngle);
    setDraft(g.working);
  }
  function end(e:ReactPointer<Element>){const g=gesture.current;if(!g||g.pointer!==e.pointerId)return;
    if(g.kind==='collect'){
      if(!g.moved){const definition=g.definition!;finish(false);setArmed(definition);setTray(false);setMessage('Tap an empty bench position, or focus the bench and press Enter.');return;}
      const p=point(e.clientX,e.clientY,g.rect);const placed=collect(config,g.initial,g.definition!,p,g.id);
      if(placed===g.initial){finish(false);setMessage('Place the whole apparatus inside the bench.');return;}g.working=placed;setTray(false);
    }else if(g.moved)move(e,true);
    finish(true);
  }
  const pointerEvents={onPointerMove:move,onPointerUp:end,onPointerCancel:(e:ReactPointer<Element>)=>{if(gesture.current?.pointer===e.pointerId)finish(false);},onLostPointerCapture:(e:ReactPointer<Element>)=>{if(gesture.current?.pointer===e.pointerId)finish(false);}};
  function change(next:LabState){if(enabled&&!gesture.current&&next!==state&&validLabState(config,next))onChange(next);}
  function cap(){if(!active||gesture.current)return;change({...state,apparatus:state.apparatus.map(a=>a.id===active.id?{...a,cap:a.cap==='closed'?'open':'closed'}:a)});}
  function benchPlace(p:LabPoint){if(!enabled||gesture.current)return;
    if(armed){const id=crypto.randomUUID(),next=collect(config,state,armed,p,id);if(next===state){setMessage('Choose a position where the whole apparatus fits.');return;}change(next);setSelected(id);setArmed(null);setMessage('Equipment placed.');}
    else if(tapMove&&active){const next=pose(state,active.id,p,active.orientation);if(next===state){setMessage('Choose a position inside the bench.');return;}change(next);setTapMove(false);}
    else setSelected(null);
  }
  function key(e:ReactKey<Element>,id:string){if(!enabled)return;
    if(e.key==='Enter'){e.preventDefault();setSelected(id);return;}
    if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','q','Q','e','E',' '].includes(e.key))return;e.preventDefault();
    if(!gesture.current){const r=svg.current!.getBoundingClientRect();begin(e.currentTarget,-1,e.key===' '?'bulb':'keyboard',id,{x:r.left+r.width/2,y:r.top+r.height/2});}
    const g=gesture.current;if(!g||g.pointer!==-1||g.id!==id)return;
    const a=g.working.apparatus.find(a=>a.id===id)!,n=e.shiftKey?2:12;
    const position={x:a.position.x+(e.key==='ArrowLeft'?-n:e.key==='ArrowRight'?n:0),y:a.position.y+(e.key==='ArrowUp'?-n:e.key==='ArrowDown'?n:0)};
    g.working=pose(g.working,id,position,a.orientation+(['q','Q'].includes(e.key)?-5:['e','E'].includes(e.key)?5:0));setDraft(g.working);
  }
  const keyUp=(e:ReactKey<Element>)=>{if(gesture.current?.pointer===-1&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','q','Q','e','E',' '].includes(e.key)){e.preventDefault();finish(true);}};
  const controls=<div className="lab-controls" ref={trayRoot}>
    <button ref={equipmentButton} className="workspace-button" disabled={!!draft} aria-expanded={tray} onClick={()=>{setTray(!tray);setOptions(false);}}>Equipment</button>
    <div className="lab-readout" aria-live="off"><strong>{active?apparatusNames[active.definitionId as EquipmentIdV2]:'Water workbench'}</strong>{active?`${(active.contents.volumeUl/1000).toFixed(1)} mL · ${Math.round(active.orientation)}°`:`${state.apparatus.length} / 12 on bench`}</div>
    {active&&<>
      <button className="workspace-button lab-icon-control" aria-label="Tilt left" onPointerDown={e=>start(e,'left',active.id)} {...pointerEvents}
        onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();if(!e.repeat){const r=e.currentTarget.getBoundingClientRect();begin(e.currentTarget,-1,'left',active.id,{x:r.x,y:r.y});}}}} onKeyUp={()=>{if(gesture.current?.pointer===-1)finish(true);}}>↶</button>
      <button className="workspace-button lab-icon-control" aria-label="Tilt right" onPointerDown={e=>start(e,'right',active.id)} {...pointerEvents}
        onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();if(!e.repeat){const r=e.currentTarget.getBoundingClientRect();begin(e.currentTarget,-1,'right',active.id,{x:r.x,y:r.y});}}}} onKeyUp={()=>{if(gesture.current?.pointer===-1)finish(true);}}>↷</button>
      {active.cap!=='none'&&<button className="workspace-button" disabled={!!draft} onClick={cap}>{active.cap==='closed'?'Open cap':'Close cap'}</button>}
      {active.definitionId==='dropper-2-v2'&&<button className="workspace-button" aria-label="Operate dropper bulb" onPointerDown={e=>start(e,'bulb',active.id)} {...pointerEvents} onKeyDown={e=>key(e,active.id)} onKeyUp={keyUp}>Hold bulb</button>}
      <button className="workspace-button lab-icon-control" disabled={!!draft} aria-label="Equipment options" aria-expanded={options} onClick={()=>{setOptions(!options);setTray(false);}}>···</button>
    </>}
    {tray&&<div className="lab-tray" style={trayDragging?{opacity:0,pointerEvents:'none'}:undefined} role="group" aria-label="Equipment inventory">
      <header><h2>Collect equipment</h2><button className="workspace-button" disabled={!!draft} onClick={()=>{setTray(false);equipmentButton.current?.focus();}}>Close</button></header>
      <div className="lab-inventory">{equipmentV2Ids.map(id=>{const g=equipmentDefinitions[id].geometry;const a:LabApparatus={id,definitionId:id,position:g.pivot,orientation:0,cap:id==='water-bottle-250-v2'?'closed':'none',contents:{material:'water',volumeUl:id==='water-bottle-250-v2'?200000:0}};
        return <button key={id} aria-label={'Collect '+apparatusNames[id]} disabled={state.apparatus.length>=12} onPointerDown={e=>start(e,'collect',crypto.randomUUID(),id)} {...pointerEvents}
          onClick={e=>{if(e.detail===0&&!gesture.current){setArmed(id);setTray(false);setMessage('Tap the bench, or focus it and press Enter to place.');svg.current?.focus();}}}>
          <svg viewBox={`-8 -8 ${g.width+16} ${g.height+22}`}><ApparatusArtwork a={a} prefix={prefix+'inventory'} shadow={false}/></svg>
          {apparatusNames[id]}<small>{id==='water-bottle-250-v2'?'200 mL water':`${equipmentDefinitions[id].capacityUl/1000} mL · empty`}</small>
        </button>;})}</div><p>Drag onto the bench, or tap an item then a position. Up to 12 apparatus.</p>
    </div>}
    {options&&active&&<div className="lab-tray lab-options" role="group" aria-label="Selected equipment options">
      <header><h2>{apparatusNames[active.definitionId as EquipmentIdV2]}</h2><button className="workspace-button" onClick={()=>setOptions(false)}>Close</button></header>
      <button className="workspace-button" onClick={()=>{setTapMove(true);setOptions(false);setMessage('Tap an empty position to move this apparatus.');}}>Tap to move</button>
      <button className="workspace-button" onClick={()=>{const i=state.apparatus.findIndex(a=>a.id===selected);setSelected(state.apparatus[(i+1)%state.apparatus.length]!.id);}}>Next apparatus</button>
      <button className="workspace-button" onClick={()=>{setOptions(false);setConfirm(true);}}>Return equipment</button>
      <p>Arrows move · Q / E tilt · Space operates the dropper bulb · Escape cancels.</p>
      <p>Water accounted for: {(state.ledger.inputUl/1000).toFixed(1)} mL, including {(state.ledger.wasteUl/1000).toFixed(1)} mL returned as waste.</p>
    </div>}
  </div>;
  const ordered=[...current.apparatus.filter(a=>a.id!==selected),...current.apparatus.filter(a=>a.id===selected)];
  const target=active&&alignment(current,active.id,active.definitionId==='dropper-2-v2');
  const selectedGeometry=active&&equipmentDefinitions[active.definitionId].geometry;
  const handle=active&&selectedGeometry?{x:Math.max(radius+4,Math.min(1196-radius,active.position.x)),y:Math.max(radius+4,active.position.y-Math.max(selectedGeometry.height,selectedGeometry.width)/2-radius-10)}:null;
  return <div className="laboratory" data-testid="laboratory" data-apparatus-count={current.apparatus.length} data-draft={!!draft} data-input-ul={current.ledger.inputUl} data-accounted-ul={current.apparatus.reduce((n,a)=>n+a.contents.volumeUl,current.ledger.wasteUl)}>
    <svg ref={svg} className="lab-canvas" viewBox="0 0 1200 675" tabIndex={enabled?0:-1} role="group" aria-label="Chemistry workbench" onKeyDown={e=>{if(e.target===e.currentTarget&&e.key==='Enter'){e.preventDefault();benchPlace({x:600,y:350});}}}>
      <defs><linearGradient id={prefix+'wall'} x2="0" y2="1"><stop stopColor="#f5f5ef"/><stop offset="1" stopColor="#e7eae0"/></linearGradient>
        <linearGradient id={prefix+'stone'} x2="0" y2="1"><stop stopColor="#f6f3e9"/><stop offset="1" stopColor="#dddccf"/></linearGradient></defs>
      <rect width="1200" height="675" fill={`url(#${prefix}wall)`}/>
      <path d="M0 190 L1200 190 L1200 645 L0 645Z" fill={`url(#${prefix}stone)`}/><path d="M0 645H1200V675H0Z" fill="#cbcfc0"/>
      <path d="M0 190H1200 M0 644H1200" stroke="#b8c4b4" strokeWidth="2"/>
      <path d="M105 79H1095L1115 89H85Z" fill="#55766c"/><path d="M85 89H1115V100H85Z" fill="#315c50"/>
      <path d="M145 100V132 M1055 100V132" stroke="#7b9385" strokeWidth="9"/><path d="M95 76H1105" stroke="#b4c6b8" strokeWidth="3"/>
      <text x="42" y="43" fill="#48695c" fontSize="20" letterSpacing="3">MEERKATS / WATER STUDIO</text>
      <text x="1157" y="43" textAnchor="end" fill="#647768" fontSize="18">DEVICE-LOCAL PREVIEW</text>
      {!current.apparatus.length&&<g pointerEvents="none"><text x="600" y="323" textAnchor="middle" fontSize="38" fill="#31584a" fontWeight="600">A bench for your questions.</text><text x="600" y="365" textAnchor="middle" fontSize="25" fill="#6c7e6d">Open Equipment to collect your first vessel.</text></g>}
      <rect width="1200" height="645" fill="transparent" onClick={e=>benchPlace(point(e.clientX,e.clientY,svg.current!.getBoundingClientRect()))}/>
      {ordered.map(a=>{const g=equipmentDefinitions[a.definitionId].geometry;return <g key={a.id} className="lab-apparatus" data-testid={'apparatus-'+a.id} data-definition={a.definitionId}
        data-x={a.position.x} data-y={a.position.y} data-angle={a.orientation} data-volume-ul={a.contents.volumeUl} data-cap={a.cap}
        role="button" tabIndex={enabled?0:-1} aria-label={`${apparatusNames[a.definitionId as EquipmentIdV2]}, ${(a.contents.volumeUl/1000).toFixed(1)} millilitres`} aria-pressed={selected===a.id}
        onPointerDown={e=>start(e,'move',a.id)} {...pointerEvents} onKeyDown={e=>key(e,a.id)} onKeyUp={keyUp}>
        <ApparatusArtwork a={a} prefix={prefix}/>
        <rect className="lab-hit" x={a.position.x-g.width/2-Math.max(g.hitPadding,radius-g.width/2)} y={a.position.y-g.height/2} width={Math.max(g.width+g.hitPadding*2,radius*2)} height={g.height}
          transform={`rotate(${a.orientation} ${a.position.x} ${a.position.y})`}/>
      </g>;})}
      {target&&<circle data-testid="alignment-target" cx={target.to.x} cy={target.to.y} r="16" fill="none" stroke="#517e64" strokeWidth="2" strokeDasharray="4 4" pointerEvents="none"/>}
      {stream&&<g data-testid="liquid-stream" data-operation={stream.operation} pointerEvents="none"><path d={`M${stream.from.x} ${stream.from.y} Q${stream.from.x} ${(stream.from.y+stream.to.y)/2} ${stream.to.x} ${stream.to.y}`} fill="none" stroke="#b2dce0" strokeWidth="7" opacity=".8"/>
        <path className={`${stream.operation==='pour'?'lab-stream':'lab-drops'}${stream.operation==='aspirate'?' lab-aspirate':''}`} d={`M${stream.from.x} ${stream.from.y} L${stream.to.x} ${stream.to.y}`} stroke="#3f97a5" strokeWidth="4" fill="none"/></g>}
      {active&&enabled&&selectedGeometry&&handle&&<g><path d={polygonPath(selectedGeometry.body!.map(p=>world(active,p)))} fill="none" stroke="#447b63" strokeWidth="2" strokeDasharray="5 4" pointerEvents="none"/>
          <path d={`M${active.position.x} ${active.position.y} L${handle.x} ${handle.y}`} stroke="#71927e" strokeDasharray="4 5" pointerEvents="none"/>
          <g className="lab-handle" data-testid="rotation-handle" role="button" aria-label="Rotate selected apparatus" tabIndex={0} onPointerDown={e=>start(e,'rotate',active.id)} {...pointerEvents} onKeyDown={e=>key(e,active.id)} onKeyUp={keyUp}>
            <circle cx={handle.x} cy={handle.y} r={radius} fill="#fbfcf4" stroke="#608974" strokeWidth="2"/><text x={handle.x} y={handle.y+radius*.36} textAnchor="middle" fontSize={radius*1.1} fill="#315f4d" pointerEvents="none">↻</text></g>
          {selectedGeometry.bulb&&<g role="button" aria-label="Dropper bulb" tabIndex={0} onPointerDown={e=>start(e,'bulb',active.id)} {...pointerEvents} onKeyDown={e=>key(e,active.id)} onKeyUp={keyUp}><circle cx={world(active,selectedGeometry.bulb.centre).x} cy={world(active,selectedGeometry.bulb.centre).y} r={radius} fill="transparent" stroke="#91b1a2" strokeDasharray="3 4"/></g>}
          {selectedGeometry.capAttachment&&<g role="button" aria-label={active.cap==='closed'?'Open bottle cap':'Close bottle cap'} tabIndex={0} onPointerDown={e=>e.stopPropagation()} onClick={cap} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();cap();}}}><circle cx={mouthFor(active).x} cy={mouthFor(active).y} r={radius*.75} fill="transparent"/></g>}
        </g>}
    </svg>
    {(draft||armed||tapMove)&&<div className="lab-preview-banner">{draft?'Preview · release to keep · Escape to cancel':armed?'Choose a position for '+apparatusNames[armed]:'Tap a new position'}</div>}
    <div className="lab-notice">Original Demo Concept — Preview / Teacher Review Pending · Water only</div>
    <span className="sr-only" role="status">{message}</span>
    {enabled&&controlsHost&&createPortal(controls,controlsHost)}
    <ConfirmDialog open={confirm} title="Return equipment?" message={`Remaining water (${((active?.contents.volumeUl??0)/1000).toFixed(1)} mL) will be recorded as waste. Other equipment stays on the bench.`}
      confirmText="Return equipment" cancelText="Keep on bench" onCancel={()=>setConfirm(false)} onConfirm={()=>{if(active)change(returnEquipment(config,state,active.id));setSelected(null);setConfirm(false);}}/>
  </div>;
}
export default function ChemistryLab({activity,state,onChange,enabled=true,controlsHost}:ActivityProps){
  if(activity.kind!=='chemistry-lab'||state.kind!=='chemistry-lab')return null;
  if(activity.config.allowedDefinitions.some(id=>!equipmentV2Ids.includes(id as EquipmentIdV2)))return <div className="activity-fallback">Original v1 laboratory record preserved. Its geometry has not been converted. Whiteboard and saved annotations remain available.</div>;
  return <LabScene key={enabled?'explore':'view'} config={activity.config} state={state} onChange={onChange} enabled={enabled} controlsHost={controlsHost}/>;
}
