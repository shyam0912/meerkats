import { describe, expect, it } from 'vitest';
import { equipmentV2Ids, v2Geometry, polygonArea, liquidFill, transformedPoint, insidePolygon } from '../../contracts/lab-geometry';
import { equipmentDefinitionIds, equipmentDefinitions, initialLabState, validLabState, transferWater, apparatusWithinBounds } from '../../contracts/lab';
import { waterLabConfig, waterLabVersion } from '../../contracts/lab-content';
import { workbenchConfig, workbenchVersion } from '../../contracts/lab-workbench-content';
import { lessonVersionSchema, initialProgress, validProgress } from '../../contracts/lesson';
import { prepareLabLaunch } from './launch';
import { createLessonSession } from '../drawing/session';
import { serializeSession, deserializeSession } from '../persistence/serialization';

describe('additive apparatus geometry gate', () => {
  it('keeps v1 ID collection, dimensions and configuration unchanged and v2 separately pinned', () => {
    expect(equipmentDefinitionIds).toEqual(['water-bottle-250-v1','beaker-250-v1','test-tube-25-v1','dropper-2-v1']);
    expect(waterLabConfig.allowedDefinitions).toEqual(equipmentDefinitionIds);
    expect(waterLabVersion.version).toBe(1); expect(workbenchVersion.version).toBe(2);
    expect(workbenchVersion.id).not.toBe(waterLabVersion.id);
    for (const [i, id] of equipmentDefinitionIds.entries()) {
      const d = equipmentDefinitions[id], [width, height] = [[100,180],[140,150],[42,170],[32,140]][i]!;
      expect(d.geometry).toEqual({ width, height, pivot: {x:width!/2,y:height!/2}, mouth: {x:width!/2,y:0}, grip:{x:width!/2,y:height!/2},
        hitPadding:12,liquidRegion:[{x:8,y:16},{x:width!-8,y:16},{x:width!-8,y:height!-8},{x:8,y:height!-8}] });
    }
  });
  it('accepts each generation only in its pinned configuration', () => {
    expect(lessonVersionSchema.parse(workbenchVersion)).toEqual(workbenchVersion);
    expect(validProgress(workbenchVersion, initialProgress(workbenchVersion))).toBe(true);
    const old = initialLabState(waterLabConfig), next = initialLabState(workbenchConfig);
    next.apparatus = old.apparatus.map((a,i) => ({...a,definitionId:equipmentV2Ids[i]!})); next.ledger = {...old.ledger};
    expect(validLabState(workbenchConfig,next)).toBe(true); expect(validLabState(waterLabConfig,next)).toBe(false);
    expect(validLabState(workbenchConfig,old)).toBe(false); expect(validLabState(waterLabConfig,old)).toBe(true);
  });
  it('round-trips both generations without rewriting geometry IDs or contents', () => {
    for (const version of [waterLabVersion,workbenchVersion]) {
      const launch=prepareLabLaunch(version), session=createLessonSession({sessionId:launch.identity.id,classId:null,subjectId:null},version);
      const snapshot=serializeSession(session,launch.identity,null);
      expect(serializeSession(deserializeSession(snapshot),launch.identity,null)).toEqual(snapshot);
    }
  });
  it('provides bounded body/cavity geometry and physically distinct dropper tip/bulb', () => {
    for (const id of equipmentV2Ids) {
      const g=v2Geometry[id]; expect(polygonArea(g.liquidRegion)).toBeGreaterThan(0);
      for(const p of [...g.body,...g.liquidRegion,g.mouth,g.grip,g.pivot]) {expect(p.x).toBeGreaterThanOrEqual(0);expect(p.x).toBeLessThanOrEqual(g.width);expect(p.y).toBeGreaterThanOrEqual(0);expect(p.y).toBeLessThanOrEqual(g.height);}
    }
    const dropper=v2Geometry['dropper-2-v2']; expect(dropper.mouth.y).toBeGreaterThan(dropper.bulb!.centre.y);
    expect(v2Geometry['water-bottle-250-v2'].capAttachment).not.toBeNull();
  });
  it('matches requested liquid area at all rotations and stays aligned to gravity', () => {
    for(const id of equipmentV2Ids) for(const angle of [-180,-120,-60,0,35,90,180]) {
      const g=v2Geometry[id], cavity=g.liquidRegion.map(p=>transformedPoint(p,g.pivot,{x:600,y:330},angle));
      for(const fraction of [.01,.1,.5,.8,.99]) {
        const fill=liquidFill(cavity,fraction);
        expect(polygonArea(fill.polygon)/polygonArea(cavity)).toBeCloseTo(fraction,8);
        expect(fill.polygon.every(p=>p.y>=fill.surfaceY-1e-8)).toBe(true);
      }
      expect(liquidFill(cavity,0).polygon).toEqual([]); expect(liquidFill(cavity,1).polygon).toEqual(cavity);
    }
  });
  it('uses cavity geometry for inside/outside and validates rotated workspace boundaries', () => {
    const g=v2Geometry['beaker-250-v2'];expect(insidePolygon({x:60,y:100},g.liquidRegion)).toBe(true);expect(insidePolygon({x:0,y:100},g.liquidRegion)).toBe(false);
    const a={id:crypto.randomUUID(),definitionId:'dropper-2-v2' as const,position:{x:600,y:330},orientation:90,cap:'none' as const,contents:{material:'water' as const,volumeUl:0}};
    expect(apparatusWithinBounds(a)).toBe(true);expect(apparatusWithinBounds({...a,position:{x:10,y:10}})).toBe(false);
  });
  it('preserves integer material accounting through v2 pour/aspirate/dispense', () => {
    let s=initialLabState(workbenchConfig);s.apparatus=initialLabState(waterLabConfig).apparatus.map((a,i)=>({...a,definitionId:equipmentV2Ids[i]!,cap:i===0?'open':'none'}));s.ledger={material:'water',inputUl:200000,wasteUl:0};
    for(const [from,to,operation,requestedUl] of [[0,1,'pour',55000],[1,3,'aspirate',2000],[3,2,'dispense',1200]] as const) {
      const r=transferWater(workbenchConfig,s,{sourceId:s.apparatus[from]!.id,destinationId:s.apparatus[to]!.id,operation,requestedUl});expect(r.ok).toBe(true);s=r.state;
      expect(validLabState(workbenchConfig,s)).toBe(true);expect(s.apparatus.reduce((n,a)=>n+a.contents.volumeUl,0)).toBe(200000);
    }
  });
});
