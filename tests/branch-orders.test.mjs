import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {test} from 'node:test';
import {browserExecutable} from '../.agents/skills/motionlab/scripts/lib.mjs';
import {chromium} from '../.agents/skills/motionlab/scripts/node_modules/playwright-core/index.mjs';
import {inspectGeometry} from '../.agents/skills/motionlab/scripts/visual-qa.mjs';

// Measure the PNG, independently of the DOM's claimed CSS dimensions.
function lengths(png) {
  const rgb=execFileSync(process.env.MOTIONLAB_FFMPEG || 'ffmpeg',['-v','error','-i','pipe:0','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],
    {input:png,windowsHide:true,maxBuffer:960*540*4,timeout:15000});
  assert.equal(rgb.length,960*540*3);
  return [0x007665,0xdb542b].map((color,row)=>{
    const y=224+row*98;
    const ink=[];
    for(let x=0;x<960;x++) if(rgb.readUIntBE((y*960+x)*3,3)===color) ink.push(x);
    assert.equal(ink[0],220);
    assert.equal(ink.at(-1),219+ink.length,'continuous bar from the common zero');
    return ink.length;
  });
}

test('monthly comparisons use one zero and scale for labels, pixels and reversible motion',{timeout:60000},async()=>{
  const browser=await chromium.launch({executablePath:browserExecutable(),headless:true,chromiumSandbox:true});
  try {
    const page=await browser.newPage({viewport:{width:960,height:540}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route(/^https?:/,r=>{errors.push(r.request().url());return r.abort()});
    await page.goto(new URL('../motion-design-library/demos/branch-orders.html',import.meta.url).href);
    const frame=async t=>{
      await page.evaluate(t=>window.__video.seek(t),t);
      const geometry=await page.evaluate(inspectGeometry);
      assert.ok(geometry.inspected>0);
      assert.deepEqual(geometry.issues,[]);
      const ticks=await page.locator('.tick').evaluateAll(nodes=>nodes.map(el=>[el.textContent,el.getBoundingClientRect().x]));
      assert.deepEqual(ticks,[['0',220],['20',370],['40',520],['60',670],['80',820]]);
      return page.screenshot();
    };
    const march=await frame(0);
    const editable=await page.locator('[data-element-id][data-element-name][data-element-type][data-motion][data-start="0"][data-end="5"]')
      .evaluateAll(nodes=>nodes.map(node=>node.dataset.elementId));
    assert.deepEqual(editable,['title','month','branch-0','branch-1']);
    assert.deepEqual(await page.locator('.name').allTextContents(),['Север','Юг']);
    assert.deepEqual(await page.locator('.value').allTextContents(),['48','64']);
    assert.equal(await page.locator('#month').textContent(),'Март');
    assert.equal(await page.locator('#lead').textContent(),'«Юг» впереди на 16 заказов');
    assert.deepEqual(lengths(march),[360,480]);
    assert.ok((await frame(2)).equals(march));
    const midway=await frame(2.4);
    assert.equal(await page.locator('#month').textContent(),'Март → Апрель');
    assert.deepEqual(await page.locator('.value').allTextContents(),['','']);
    assert.equal(await page.locator('#lead').textContent(),'');
    assert.deepEqual(lengths(midway),[450,450]);
    const april=await frame(2.8);
    assert.equal(await page.locator('#month').textContent(),'Апрель');
    assert.deepEqual(await page.locator('.value').allTextContents(),['72','56']);
    assert.equal(await page.locator('#lead').textContent(),'«Север» впереди на 16 заказов');
    assert.deepEqual(lengths(april),[540,420]);
    assert.ok((await frame(4.9)).equals(april));
    assert.ok((await frame(2.4)).equals(midway));
    assert.ok((await frame(0)).equals(march));
    assert.deepEqual(errors,[]);
  } finally {await browser.close()}
});
