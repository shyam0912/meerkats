import { expect, type Page } from '@playwright/test';
import type { LabState } from '../../contracts/lab';
import { WORKBENCH } from '../../contracts/lab-workbench-content';
import { plantRecord } from './plant';
export const lab= (page:Page)=>page.getByTestId('laboratory');
export const apparatus=(page:Page,kind:string)=>page.locator(`[data-definition="${kind}"]`);
export async function labPoint(page:Page,x:number,y:number){const b=(await page.locator('.lab-canvas').boundingBox())!;return{x:b.x+x*b.width/1200,y:b.y+y*b.height/675};}
export async function labSaved(page:Page){await expect(page.locator('.interactive-save')).toHaveText('Saved on this device');}
export async function savedLab(page:Page){const record=await plantRecord(page),state=record.snapshot.lesson!.progress.states[WORKBENCH.activity] as LabState;return {record,state,revision:record.snapshot.lesson!.progress.localRevision};}
export async function launchLab(page:Page){await page.goto('/dev/chemistry-lab');await expect(lab(page)).toBeVisible();await labSaved(page);}
export async function collectLab(page:Page,name:string,x:number,y:number){await page.getByRole('button',{name:'Equipment',exact:true}).click();
  const b=(await page.getByRole('button',{name:'Collect '+name,exact:true}).boundingBox())!,p=await labPoint(page,x,y);
  await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.mouse.move(p.x,p.y,{steps:14});await page.mouse.up();await labSaved(page);
}
export async function selectLab(page:Page,kind:string){const item=apparatus(page,kind).first();const x=Number(await item.getAttribute('data-x')),y=Number(await item.getAttribute('data-y')),p=await labPoint(page,x,y);await page.mouse.click(p.x,p.y);await expect(item).toHaveAttribute('aria-pressed','true');}
export async function moveLab(page:Page,kind:string,x:number,y:number){const item=apparatus(page,kind).first(),a=await labPoint(page,Number(await item.getAttribute('data-x')),Number(await item.getAttribute('data-y'))),b=await labPoint(page,x,y);
  await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:14});await page.mouse.up();await labSaved(page);
}
export async function startBottlePour(page:Page){await selectLab(page,'water-bottle-250-v2');const bottle=apparatus(page,'water-bottle-250-v2');if(await bottle.getAttribute('data-cap')==='closed')await page.getByRole('button',{name:'Open cap',exact:true}).click();
  const handle=(await page.getByTestId('rotation-handle').boundingBox())!,centre=await labPoint(page,625,270),start={x:handle.x+handle.width/2,y:handle.y+handle.height/2},distance=centre.y-start.y;
  await page.mouse.move(start.x,start.y);await page.mouse.down();await page.mouse.move(centre.x+distance,centre.y,{steps:16});
  await expect(page.getByTestId('liquid-stream')).toHaveAttribute('data-operation','pour');return start;
}
