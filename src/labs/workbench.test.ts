import { expect, it } from 'vitest';
import { initialLabState, validLabState } from '../../contracts/lab';
import { workbenchConfig as config } from '../../contracts/lab-workbench-content';
import { collect, pose, alignment, transferStep, returnEquipment, fillFor } from './workbench';
function setup(){let s=initialLabState(config);s=collect(config,s,'water-bottle-250-v2',{x:625,y:270});s=collect(config,s,'beaker-250-v2',{x:650,y:450});s=collect(config,s,'test-tube-25-v2',{x:900,y:500});s=collect(config,s,'dropper-2-v2',{x:650,y:420});return s;}
it('collects stable fresh identities within limits and accounts for all introduced water',()=>{
  let s=setup();expect(new Set(s.apparatus.map(a=>a.id)).size).toBe(4);expect(s.ledger.inputUl).toBe(200000);
  expect(collect(config,s,'beaker-250-v2',{x:0,y:0})).toBe(s);
  while(s.apparatus.length<12)s=collect(config,s,'beaker-250-v2',{x:600,y:400});
  expect(collect(config,s,'beaker-250-v2',{x:600,y:400})).toBe(s);expect(validLabState(config,s)).toBe(true);
});
it('moves and rotates without mutating inputs and rejects invalid boundary poses',()=>{
  const s=setup(),id=s.apparatus[0]!.id,before=JSON.stringify(s),next=pose(s,id,{x:500,y:300},90);
  expect(next.apparatus[0]!.orientation).toBe(90);expect(JSON.stringify(s)).toBe(before);
  expect(pose(next,id,{x:0,y:0},90)).toBe(next);expect(pose(s,id,{x:625,y:270},365).apparatus[0]!.orientation).toBe(5);
});
it('requires open cap, sufficient tilt, wet outlet, receiving alignment and capacity',()=>{
  let s=setup();const id=s.apparatus[0]!.id;
  s=pose(s,id,{x:625,y:270},90);expect(alignment(s,id,false)).toBeNull();
  s.apparatus[0]!.cap='open';expect(alignment(s,id,false)?.destinationId).toBe(s.apparatus[1]!.id);
  expect(alignment(pose(s,id,{x:625,y:270},0),id,false)).toBeNull();
  expect(alignment(pose(s,id,{x:300,y:270},90),id,false)).toBeNull();
  s.apparatus[1]!.contents.volumeUl=250000;s.ledger.inputUl+=250000;expect(alignment(s,id,false)).toBeNull();
});
it('commits atomic integer transfer previews, preserves conservation and allows complete rollback',()=>{
  let s=setup();const id=s.apparatus[0]!.id;s.apparatus[0]!.cap='open';s=pose(s,id,{x:625,y:270},90);
  const before=JSON.stringify(s);let draft=s,remainder=0;
  for(let i=0;i<20;i++){const step=transferStep(config,draft,id,false,25,remainder);draft=step.state;remainder=step.remainder;}
  expect(draft.apparatus[1]!.contents.volumeUl).toBe(25000);expect(draft.apparatus[0]!.contents.volumeUl).toBe(175000);
  expect(JSON.stringify(s)).toBe(before);expect(validLabState(config,draft)).toBe(true);
  expect(draft.apparatus.reduce((n,a)=>n+a.contents.volumeUl,0)).toBe(200000);
});
it('aspirates only from liquid and dispenses into another receiver without creating material',()=>{
  const s=setup();s.apparatus[0]!.contents.volumeUl=140000;s.apparatus[1]!.contents.volumeUl=60000;
  const dropper=s.apparatus[3]!.id;expect(fillFor(s.apparatus[1]!).surfaceY).toBeLessThan(515);
  expect(alignment(s,dropper,true)?.operation).toBe('aspirate');let draft=s;
  for(let i=0;i<20;i++)draft=transferStep(config,draft,dropper,true,50).state;
  expect(draft.apparatus[3]!.contents.volumeUl).toBe(2000);
  draft=pose(draft,dropper,{x:900,y:300},0);expect(alignment(draft,dropper,true)?.operation).toBe('dispense');
  for(let i=0;i<10;i++)draft=transferStep(config,draft,dropper,true,50).state;
  expect(draft.apparatus[2]!.contents.volumeUl).toBe(600);expect(validLabState(config,draft)).toBe(true);
  expect(draft.apparatus.reduce((n,a)=>n+a.contents.volumeUl,0)).toBe(200000);
});
it('records returned water as waste and rejects stale or disallowed collection',()=>{
  const s=setup(),next=returnEquipment(config,s,s.apparatus[0]!.id);
  expect(next.ledger.wasteUl).toBe(200000);expect(next.apparatus).toHaveLength(3);expect(validLabState(config,next)).toBe(true);
  expect(returnEquipment(config,s,'missing')).toBe(s);expect(collect({...config,allowedDefinitions:['beaker-250-v2']},s,'water-bottle-250-v2',{x:600,y:400})).toBe(s);
});
