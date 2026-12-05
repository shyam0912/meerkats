import { memo } from 'react';
import { equipmentDefinitions, type LabApparatus } from '../../contracts/lab';
import { liquidFill } from '../../contracts/lab-geometry';
import { fillFor, world, polygonPath } from './workbench';

/** Glass, fluid and reflections are separate SVG layers. Fluid is rendered in
 * world coordinates, never inside the vessel's rotated group. */
export default memo(function ApparatusArtwork({a,prefix,shadow=true}:{a:LabApparatus;prefix:string;shadow?:boolean}) {
  const d=equipmentDefinitions[a.definitionId],g=d.geometry;if(!g.body)return null;
  const body=polygonPath(g.body),fluid=fillFor(a),id=prefix+a.id,transform=`translate(${a.position.x} ${a.position.y}) rotate(${a.orientation}) translate(${-g.pivot.x} ${-g.pivot.y})`;
  const surface=fluid.polygon.filter(p=>Math.abs(p.y-fluid.surfaceY)<.001),left=Math.min(...surface.map(p=>p.x)),right=Math.max(...surface.map(p=>p.x));
  const bottom=Math.max(...g.body.map(p=>world(a,p).y));
  const graduations=a.definitionId==='dropper-2-v2'?[.5,1,1.5]:a.definitionId==='test-tube-25-v2'?[5,10,15,20]:[50,100,150,200];
  return <g pointerEvents="none" aria-hidden="true">
    <defs>
      <linearGradient id={id+'glass'}><stop offset="0" stopColor="#a6ceca" stopOpacity=".30"/><stop offset=".2" stopColor="white" stopOpacity=".65"/><stop offset=".48" stopColor="#e5f4f0" stopOpacity=".15"/><stop offset=".85" stopColor="white" stopOpacity=".65"/><stop offset="1" stopColor="#81aaa6" stopOpacity=".38"/></linearGradient>
      <linearGradient id={id+'water'} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#a1dce2" stopOpacity=".75"/><stop offset="1" stopColor="#4b9fad" stopOpacity=".85"/></linearGradient>
      <clipPath id={id+'body'}><path d={body}/></clipPath>
    </defs>
    {shadow&&<ellipse cx={a.position.x+5} cy={Math.min(660,bottom+8)} rx={Math.min(83,g.width*.52+Math.abs(Math.sin(a.orientation*Math.PI/180))*30)} ry="7" fill="#51635a" opacity=".13"/>}
    <g transform={transform}><path d={body} fill={`url(#${id}glass)`} stroke="#729691" strokeWidth="1.7"/></g>
    {a.contents.volumeUl>0&&<g data-testid={'liquid-'+a.id}>
      <path d={polygonPath(fluid.polygon)} fill={`url(#${id}water)`} stroke="#3c8793" strokeWidth=".8"/>
      {surface.length>=2&&<path data-testid={'meniscus-'+a.id} d={`M${left},${fluid.surfaceY-1} Q${(left+right)/2},${fluid.surfaceY+1.2} ${right},${fluid.surfaceY-1}`} fill="none" stroke="#236f7c" strokeWidth="1.7"/>}
    </g>}
    <g transform={transform}>
      <g clipPath={`url(#${id}body)`}>
        <path d={`M${g.width*.17} 20 Q${g.width*.10} ${g.height*.5} ${g.width*.18} ${g.height-18}`} fill="none" stroke="white" strokeWidth="5" opacity=".8"/>
        <path d={`M${g.width*.85} 28 L${g.width*.87} ${g.height-21}`} stroke="white" strokeWidth="2.5" opacity=".65"/>
        {graduations.map(ml=>{const y=liquidFill(g.liquidRegion,ml*1000/d.capacityUl).surfaceY;return <g key={ml} stroke="#345d59" fill="#345d59" opacity=".85">
          <path d={`M${g.width*.55} ${y} h${g.width*.18}`} strokeWidth="1.1"/>
          <text x={g.width*.51} y={y+3} textAnchor="end" stroke="none" fontSize={g.width>70?10:7}>{ml}</text>
        </g>;})}
      </g>
      <path d={body} fill="none" stroke="#5f8984" strokeWidth="1.7"/>
      {g.bulb&&<g><ellipse cx={g.bulb.centre.x} cy={g.bulb.centre.y} rx={g.bulb.rx} ry={g.bulb.ry} fill="#315e57" stroke="#244c45" strokeWidth="2"/>
        <path d="M12 17 Q8 31 13 42" fill="none" stroke="#71918a" strokeWidth="4" strokeLinecap="round"/><path d="M18 58 H36" stroke="#203f38" strokeWidth="5"/></g>}
      {g.capAttachment&&<g transform={a.cap==='closed'?'translate(34 0)':'translate(68 3) rotate(18)'}>
        <rect width="32" height="18" rx="4" fill="#547e72" stroke="#31574e" strokeWidth="1.5"/>
        {[5,10,15,20,25].map(x=><path key={x} d={`M${x} 3 v12`} stroke="#8aa699" strokeWidth="1.4"/>)}
      </g>}
    </g>
  </g>;
});
