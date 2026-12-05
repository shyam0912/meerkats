import { apparatusWithinBounds, equipmentDefinitions, MAX_LAB_APPARATUS, validLabState, transferWater,
  type LabApparatus, type LabConfig, type LabState } from '../../contracts/lab';
import { insidePolygon, liquidFill, transformedPoint, type LabPoint, type EquipmentIdV2 } from '../../contracts/lab-geometry';
export const apparatusNames: Record<EquipmentIdV2,string> = { 'water-bottle-250-v2':'Water bottle', 'beaker-250-v2':'Beaker', 'test-tube-25-v2':'Test tube', 'dropper-2-v2':'Dropper' };
export const polygonPath = (points: readonly LabPoint[]) => points.length ? points.map((p,i)=>`${i?'L':'M'}${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(' ')+' Z' : '';
export const world = (a: LabApparatus, point: LabPoint) => transformedPoint(point,equipmentDefinitions[a.definitionId].geometry.pivot,a.position,a.orientation);
export const cavity = (a: LabApparatus) => equipmentDefinitions[a.definitionId].geometry.liquidRegion.map(p=>world(a,p));
export const fillFor = (a: LabApparatus) => liquidFill(cavity(a),a.contents.volumeUl/equipmentDefinitions[a.definitionId].capacityUl);
export const mouthFor = (a: LabApparatus) => world(a,equipmentDefinitions[a.definitionId].geometry.mouth);
export const normalizeAngle = (a: number) => ((a + 180) % 360 + 360) % 360 - 180;
export function pose(state: LabState,id:string,position:LabPoint,orientation:number): LabState {
  const a=state.apparatus.find(a=>a.id===id); if(!a)return state;
  const next={...a,position,orientation:normalizeAngle(orientation)}; if(!apparatusWithinBounds(next))return state;
  return {...state,apparatus:state.apparatus.map(a=>a.id===id?next:a)};
}
export function collect(config:LabConfig,state:LabState,definitionId:EquipmentIdV2,position:LabPoint,id:string=crypto.randomUUID()):LabState {
  if(state.apparatus.length>=MAX_LAB_APPARATUS||!config.allowedDefinitions.includes(definitionId))return state;
  const bottle=definitionId==='water-bottle-250-v2',volumeUl=bottle?200000:0;
  const a:LabApparatus={id,definitionId,position,orientation:0,cap:bottle?'closed':'none',contents:{material:'water',volumeUl}};
  const next:LabState={...state,apparatus:[...state.apparatus,a],ledger:{...state.ledger,inputUl:state.ledger.inputUl+volumeUl}};
  return validLabState(config,next)?next:state;
}
export function returnEquipment(config:LabConfig,state:LabState,id:string):LabState {
  const a=state.apparatus.find(a=>a.id===id);if(!a)return state;
  const next={...state,apparatus:state.apparatus.filter(a=>a.id!==id),ledger:{...state.ledger,wasteUl:state.ledger.wasteUl+a.contents.volumeUl}};
  return validLabState(config,next)?next:state;
}
/** Receiving opening is the cavity cross-section just below the lip. Its generous
 * horizontal tolerance makes touch alignment usable without inventing extra water. */
export function receivingSpan(a:LabApparatus):{left:number;right:number;y:number}|null {
  if(Math.abs(a.orientation)>25||a.cap==='closed'||!equipmentDefinitions[a.definitionId].operations.includes('receive'))return null;
  const g=equipmentDefinitions[a.definitionId].geometry,y=g.mouth.y+6,xs:number[]=[];
  for(let i=0;i<g.liquidRegion.length;i++) {const p=g.liquidRegion[i]!,q=g.liquidRegion[(i+1)%g.liquidRegion.length]!;
    if((p.y<=y&&q.y>y)||(q.y<=y&&p.y>y))xs.push(p.x+(q.x-p.x)*(y-p.y)/(q.y-p.y));}
  if(xs.length<2)return null;
  const points=[world(a,{x:Math.min(...xs),y}),world(a,{x:Math.max(...xs),y})];
  return {left:Math.min(...points.map(p=>p.x))-12,right:Math.max(...points.map(p=>p.x))+12,y:Math.min(...points.map(p=>p.y))};
}
export type Alignment={sourceId:string;destinationId:string;operation:'pour'|'aspirate'|'dispense';from:LabPoint;to:LabPoint;rateUl:number};
export function alignment(state:LabState,id:string,bulb:boolean):Alignment|null {
  const a=state.apparatus.find(a=>a.id===id);if(!a||a.cap==='closed')return null;
  const d=equipmentDefinitions[a.definitionId],tip=mouthFor(a);
  if(bulb&&d.operations.includes('aspirate')&&a.contents.volumeUl<d.capacityUl){
    const source=[...state.apparatus].reverse().find(b=>b.id!==id&&b.cap!=='closed'&&b.contents.volumeUl>0&&equipmentDefinitions[b.definitionId].operations.includes('pour')&&insidePolygon(tip,fillFor(b).polygon));
    if(source)return {sourceId:source.id,destinationId:a.id,operation:'aspirate',from:tip,to:world(a,{x:d.geometry.mouth.x,y:d.geometry.mouth.y-32}),rateUl:2000};
  }
  if(a.contents.volumeUl<=0)return null;
  const operation=bulb&&d.operations.includes('dispense')?'dispense':!bulb&&d.operations.includes('pour')?'pour':null;
  if(!operation||(operation==='pour'&&(Math.abs(a.orientation)<55||tip.y<fillFor(a).surfaceY-4)))return null;
  const candidates=state.apparatus.filter(b=>b.id!==id&&b.contents.volumeUl<equipmentDefinitions[b.definitionId].capacityUl)
    .map(b=>({b,span:receivingSpan(b)})).filter((v):v is {b:LabApparatus;span:NonNullable<ReturnType<typeof receivingSpan>>}=>!!v.span)
    .filter(({span})=>tip.x>=span.left&&tip.x<=span.right&&span.y-tip.y>=-6&&span.y-tip.y<=180).sort((a,b)=>a.span.y-b.span.y);
  const dest=candidates[0];return dest?{sourceId:id,destinationId:dest.b.id,operation,from:tip,to:{x:Math.max(dest.span.left+12,Math.min(dest.span.right-12,tip.x)),y:dest.span.y},rateUl:operation==='pour'?50000:1200}:null;
}
/** Integer elapsed-millisecond accounting; SVG particles and animation frames
 * never contribute volume. Caller runs only while an attended gesture is active. */
export function transferStep(config:LabConfig,state:LabState,id:string,bulb:boolean,elapsedMs:number,remainder=0) {
  const target=alignment(state,id,bulb);if(!target)return {state,stream:null,remainder:0};
  const amount=target.rateUl*Math.max(0,Math.min(100,Math.floor(elapsedMs)))+remainder;
  const requestedUl=Math.floor(amount/1000);if(!requestedUl)return {state,stream:null,remainder:amount};
  const result=transferWater(config,state,{...{sourceId:target.sourceId,destinationId:target.destinationId,operation:target.operation},requestedUl});
  return {state:result.state,stream:result.ok?target:null,remainder:amount%1000};
}
