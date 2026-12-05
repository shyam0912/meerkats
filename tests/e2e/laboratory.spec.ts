import { test, expect } from '@playwright/test';
import { apparatus,collectLab,lab,labPoint,labSaved,launchLab,moveLab,savedLab,selectLab,startBottlePour } from '../helpers/laboratory';

for(const [width,height] of [[1920,1080],[1280,720],[1024,600]] as const) test(`free water workbench workflow, conservation, annotation and recovery at ${width}`,async({page},info)=>{
  await page.setViewportSize({width,height});const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))errors.push(r.url());});
  await launchLab(page);await page.screenshot({path:info.outputPath('01-empty-laboratory.png')});
  await page.getByRole('button',{name:'Equipment',exact:true}).click();await page.screenshot({path:info.outputPath('02-inventory.png')});await page.getByRole('button',{name:'Close',exact:true}).click();
  await collectLab(page,'Water bottle',625,270);await collectLab(page,'Beaker',650,450);await collectLab(page,'Test tube',900,500);await collectLab(page,'Dropper',350,420);
  await expect(lab(page)).toHaveAttribute('data-apparatus-count','4');await page.screenshot({path:info.outputPath('03-apparatus.png')});
  const initial=await savedLab(page);expect(initial.state.ledger.inputUl).toBe(200000);
  await selectLab(page,'water-bottle-250-v2');await page.getByRole('button',{name:'Open cap',exact:true}).click();await labSaved(page);await page.screenshot({path:info.outputPath('04-open-bottle.png')});
  const beforePour=await savedLab(page),start=await startBottlePour(page);
  await expect.poll(async()=>Number(await apparatus(page,'beaker-250-v2').getAttribute('data-volume-ul'))).toBeGreaterThan(20000);
  expect((await savedLab(page)).state).toEqual(beforePour.state);await page.screenshot({path:info.outputPath('05-pouring.png')});
  await page.mouse.move(start.x,start.y,{steps:12});await expect(page.getByTestId('liquid-stream')).toHaveCount(0);await page.mouse.up();await labSaved(page);
  const poured=await savedLab(page);expect(poured.revision).toBe(beforePour.revision+1);expect(poured.state.apparatus[1]!.contents.volumeUl).toBeGreaterThan(20000);await page.screenshot({path:info.outputPath('06-filled-beaker.png')});
  // Put the tip into the actual visible liquid, derived from the saved fill amount.
  await moveLab(page,'dropper-2-v2',650,415);await selectLab(page,'dropper-2-v2');const bulb=page.getByRole('button',{name:'Operate dropper bulb',exact:true});
  const b=(await bulb.boundingBox())!;await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();
  await expect(page.getByTestId('liquid-stream')).toHaveAttribute('data-operation','aspirate');await page.screenshot({path:info.outputPath('07-aspiration.png')});
  await expect.poll(async()=>Number(await apparatus(page,'dropper-2-v2').getAttribute('data-volume-ul'))).toBeGreaterThan(1500);await page.mouse.up();await labSaved(page);
  await moveLab(page,'dropper-2-v2',900,300);const d=(await bulb.boundingBox())!;await page.mouse.move(d.x+d.width/2,d.y+d.height/2);await page.mouse.down();
  await expect(page.getByTestId('liquid-stream')).toHaveAttribute('data-operation','dispense');await page.screenshot({path:info.outputPath('08-dispensing.png')});
  await expect.poll(async()=>Number(await apparatus(page,'test-tube-25-v2').getAttribute('data-volume-ul'))).toBeGreaterThan(300);await page.mouse.up();await labSaved(page);
  const transferred=await savedLab(page);expect(transferred.state.apparatus.reduce((n,a)=>n+a.contents.volumeUl,0)).toBe(200000);
  const cancelBefore=await savedLab(page);await startBottlePour(page);await page.keyboard.press('Escape');await page.mouse.up();await labSaved(page);expect((await savedLab(page)).state).toEqual(cancelBefore.state);
  await page.getByRole('button',{name:'Annotate',exact:true}).click();const p=await labPoint(page,450,410);await page.mouse.click(p.x,p.y);await expect(page.getByRole('region',{name:'Content annotation surface'})).toHaveAttribute('data-ink-count','1');
  await page.screenshot({path:info.outputPath('09-annotation.png')});await page.getByRole('button',{name:'Whiteboard',exact:true}).click();await page.getByRole('region',{name:'Whiteboard drawing surface'}).click();
  await page.getByRole('button',{name:'Explore',exact:true}).click();await labSaved(page);expect((await savedLab(page)).state).toEqual(cancelBefore.state);
  await page.getByRole('button',{name:'Focus',exact:true}).click();await page.screenshot({path:info.outputPath('10-focus.png')});await page.getByRole('button',{name:'Leave focus',exact:true}).click();await labSaved(page);
  const final=await savedLab(page),url=page.url();await page.reload();await labSaved(page);expect((await savedLab(page)).state).toEqual(final.state);expect(page.url()).toBe(url);
  await expect(page.getByRole('region',{name:'Content annotation surface'})).toHaveAttribute('data-ink-count','1');await page.screenshot({path:info.outputPath('11-recovered.png')});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight)).toBe(true);
  for(const name of ['Equipment','Whiteboard','Explore','Annotate','Focus']){const box=(await page.getByRole('button',{name,exact:true}).boundingBox())!;expect(box.height).toBeGreaterThanOrEqual(56);expect(box.x+box.width).toBeLessThanOrEqual(width);expect(box.y+box.height).toBeLessThanOrEqual(height);}
  expect(errors).toEqual([]);
});

test('tap and keyboard placement, cap, movement, rotation and cancelled gestures',async({page})=>{
  await launchLab(page);await page.getByRole('button',{name:'Equipment',exact:true}).click();await page.getByRole('button',{name:'Collect Water bottle',exact:true}).click();
  const p=await labPoint(page,500,350);await page.mouse.click(p.x,p.y);await labSaved(page);await expect(lab(page)).toHaveAttribute('data-apparatus-count','1');
  const placed=await savedLab(page),bottle=apparatus(page,'water-bottle-250-v2');await bottle.focus();await page.keyboard.press('ArrowRight');await page.keyboard.press('e');await labSaved(page);
  expect((await savedLab(page)).state.apparatus[0]!.position.x).toBe(placed.state.apparatus[0]!.position.x+12);expect((await savedLab(page)).state.apparatus[0]!.orientation).toBe(5);
  await page.getByRole('button',{name:'Open cap',exact:true}).click();await labSaved(page);const before=await savedLab(page);
  const a=await labPoint(page,512,350),b=await labPoint(page,800,400);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:8});await page.keyboard.press('Escape');await page.mouse.up();
  expect((await savedLab(page)).state).toEqual(before.state);
  await page.getByRole('button',{name:'Equipment',exact:true}).click();await page.getByRole('button',{name:'Collect Beaker',exact:true}).press('Enter');await page.locator('.lab-canvas').press('Enter');await labSaved(page);expect((await savedLab(page)).state.apparatus).toHaveLength(2);
});

test('pointer cancellation, loss of capture, blur and resize discard the whole draft',async({page})=>{
  await launchLab(page);await collectLab(page,'Water bottle',400,300);const before=await savedLab(page);
  for(const kind of ['pointercancel','lostpointercapture','blur','visibilitychange','resize']){
    const a=await labPoint(page,400,300),b=await labPoint(page,650,380);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:8});
    if(kind==='blur')await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
    else if(kind==='visibilitychange')await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    else if(kind==='resize')await page.setViewportSize({width:1190,height:760});
    else await apparatus(page,'water-bottle-250-v2').dispatchEvent(kind,{pointerId:1});
    await page.mouse.up();await expect(lab(page)).toHaveAttribute('data-draft','false');expect((await savedLab(page)).state).toEqual(before.state);
  }
});

test('touch movement ignores secondary pointers and cancellation restores the committed pose',async({page})=>{
  await launchLab(page);await collectLab(page,'Beaker',400,350);const before=await savedLab(page);
  const cdp=await page.context().newCDPSession(page),a=await labPoint(page,400,350),b=await labPoint(page,550,400);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...a,id:1}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...b,id:1}]});
  await expect(lab(page)).toHaveAttribute('data-draft','true');
  await apparatus(page,'beaker-250-v2').dispatchEvent('pointerdown',{pointerId:99,isPrimary:false,pointerType:'touch',button:0,buttons:1,clientX:a.x,clientY:a.y});
  await apparatus(page,'beaker-250-v2').dispatchEvent('pointercancel',{pointerId:99});
  await expect(lab(page)).toHaveAttribute('data-draft','true');expect((await savedLab(page)).state).toEqual(before.state);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
  await expect(lab(page)).toHaveAttribute('data-draft','false');expect((await savedLab(page)).state).toEqual(before.state);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...a,id:2}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...b,id:2}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await labSaved(page);
  expect((await savedLab(page)).revision).toBe(before.revision+1);
  expect((await savedLab(page)).state.apparatus[0]!.position.x).toBeGreaterThan(540);
  // Capture routes outside release to the original element; invalid outside poses are rejected.
  await page.mouse.move(b.x,b.y);await page.mouse.down();await page.mouse.move(1,1);await page.mouse.up();
  await expect(lab(page)).toHaveAttribute('data-draft','false');await labSaved(page);
  expect((await savedLab(page)).state.apparatus).toHaveLength(1);await cdp.detach();
});

test('inventory limit and confirmed return preserve water accounting',async({page})=>{
  await launchLab(page);await collectLab(page,'Water bottle',400,300);
  for(let i=0;i<11;i++)await collectLab(page,'Beaker',550+(i%4)*120,300+Math.floor(i/4)*100);
  await expect(lab(page)).toHaveAttribute('data-apparatus-count','12');await page.getByRole('button',{name:'Equipment',exact:true}).click();
  for(const name of ['Water bottle','Beaker','Test tube','Dropper'])await expect(page.getByRole('button',{name:'Collect '+name,exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Close',exact:true}).click();await selectLab(page,'water-bottle-250-v2');
  await page.getByRole('button',{name:'Equipment options',exact:true}).click();await page.getByRole('button',{name:'Return equipment',exact:true}).click();
  await page.getByRole('button',{name:'Keep on bench',exact:true}).click();expect((await savedLab(page)).state.apparatus).toHaveLength(12);
  await page.getByRole('button',{name:'Equipment options',exact:true}).click();await page.getByRole('button',{name:'Return equipment',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Return equipment',exact:true}).click();await labSaved(page);
  const after=await savedLab(page);expect(after.state.ledger).toEqual({material:'water',inputUl:200000,wasteUl:200000});expect(after.state.apparatus).toHaveLength(11);
  await page.reload();await labSaved(page);expect((await savedLab(page)).state).toEqual(after.state);
});
