import { test, expect } from '@playwright/test';
// All API calls are intercepted. Browser tests never contact the real database.
const jpeg='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
async function mock(page,{done=false,enabled=true}={}) {
 let phase=done?'done':'print',selected=null,uploaded=false;const requests=[];
 const start=new Date(Math.floor(Date.now()/43200000)*43200000).toISOString();
 const ends=new Date(Date.parse(start)+43200000).toISOString();
 await page.route('**/api/**',async route=>{
  const req=route.request(),url=new URL(req.url());requests.push(url.pathname);
  const common={server_now:new Date().toISOString(),round_id:start,ends_at:ends};
  if(url.pathname==='/api/featured')return route.fulfill({json:{...common,featured:null}});
  if(url.pathname.startsWith('/api/images/'))return route.fulfill({contentType:'image/png',body:Buffer.from(jpeg.split(',')[1],'base64')});
  if(url.pathname==='/api/vote') {
   if(req.method()==='POST') selected=req.postDataJSON().value;
   return route.fulfill({json:{...common,eligible:true,selected}});
  }
  if(url.pathname==='/api/exchange') {
   const body=req.method()==='POST'?req.postDataJSON():{};
   if(body.action==='print')phase='printing';
   if(body.action==='complete')phase='done';
   if(body.action==='upload')uploaded=true;
   const key='a'.repeat(32),publicId='11111111-1111-4111-8111-111111111111';
   return route.fulfill({json:{phase,moments_enabled:enabled,uploaded,can_upload:enabled&&!uploaded,photo_type:'moment',captured_at:common.server_now,server_now:common.server_now,cache_key:phase==='print'?null:key,public_image_id:phase==='print'?null:publicId,image_url:phase==='print'?null:'/api/images/'+publicId}});
  }
  return route.abort();
 });
 return requests;
}

test('printer animation completes before voting, selected vote persists on refresh, no counts',async({page})=>{
 await mock(page,{enabled:false});await page.goto('/');
 await expect(page.getByRole('button',{name:'Capture a moment'})).toBeDisabled();
 await expect(page.getByRole('button',{name:'Like',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Print picture',exact:true}).click();
 await expect(page.locator('.printer')).toHaveClass(/run/);
 await expect(page.getByRole('button',{name:'Like',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Like',exact:true})).toBeVisible({timeout:15000});
 await expect(page.locator('.printer')).not.toHaveClass(/run/);
 await page.getByRole('button',{name:'Like',exact:true}).click();
 await expect(page.getByRole('button',{name:'Like',exact:true})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:'Dislike',exact:true}).click();
 await page.reload();
 await expect(page.getByRole('button',{name:'Dislike',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('.moment-voting')).not.toContainText(/\d/);
 await expect(page.locator('.first-reveal')).toHaveText("The world is choosing its favourite moment.");
 await page.screenshot({path:'test-results/printer-desktop.png',fullPage:true});
});

test('camera switch, capture, retake and submit remain available on mobile',async({page,context})=>{
 await context.grantPermissions(['camera']);
 await page.addInitScript(() => {
  window.cameraDirections = [];
  navigator.mediaDevices.getUserMedia = async constraints => {
   window.cameraDirections.push(constraints.video.facingMode.ideal);
   const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240;
   const ctx = canvas.getContext('2d');
   ctx.fillStyle = '#788f75'; ctx.fillRect(0, 0, 320, 240);
   const stream = canvas.captureStream(10);
   const timer = setInterval(() => { ctx.fillRect(0, 0, 320, 240); if (!stream.getTracks().some(t => t.readyState === 'live')) clearInterval(timer); }, 100);
   return stream;
  };
 });
 await page.setViewportSize({width:390,height:844});
 await mock(page);await page.goto('/');await page.getByRole('button',{name:'Capture a moment'}).click();
 await expect(page.getByRole('dialog')).toBeVisible();
 await page.getByRole('button',{name:'Use front camera'}).click();
 await expect(page.getByRole('button',{name:'Capture',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Capture',exact:true}).click();
 await expect(page.getByAltText('Your captured moment')).toBeVisible();
 await page.getByRole('button',{name:'Retake'}).click();
 await expect(page.getByRole('button',{name:'Capture',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Capture',exact:true}).click();
 await page.getByRole('button',{name:'Submit moment'}).click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Capture a moment'})).toBeDisabled();
 await expect(page.getByRole('button',{name:'Print picture',exact:true})).toBeEnabled();
 expect(await page.evaluate(() => window.cameraDirections)).toEqual(['environment','user','user']);
 await page.screenshot({path:'test-results/printer-mobile.png',fullPage:true});
});

test('featured photograph has only revealed likes and stable image URL, without second-by-second requests',async({page})=>{
 const requests=await mock(page,{done:true});
 const now=Date.now();
 await page.route('**/api/featured',route=>route.fulfill({json:{server_now:new Date(now).toISOString(),round_id:new Date(now-1000).toISOString(),ends_at:new Date(now+600000).toISOString(),featured:{edition:7,image_url:'/api/images/77777777-7777-4777-8777-777777777777',likes:12,captured_at:new Date(now-60000).toISOString()}}}));
 await page.route('**/api/images/77777777-7777-4777-8777-777777777777',route=>route.fulfill({contentType:'image/png',body:Buffer.from(jpeg.split(',')[1],'base64')}));
 await page.goto('/');await expect(page.locator('.featured-print')).toContainText('Edition 7');
 await expect(page.locator('.featured-print')).toContainText('12 likes');
 const count=requests.length;await page.waitForTimeout(2200);expect(requests.length).toBe(count);
 await expect(page.locator('.featured-print img')).toHaveAttribute('src','/api/images/77777777-7777-4777-8777-777777777777');
});

test('reveal boundary refreshes metadata while an unchanged featured image is downloaded only once',async({page})=>{
 await mock(page,{done:true});let metadataCalls=0,imageCalls=0;
 await page.route('**/api/featured',route=>{
  metadataCalls++;const now=Date.now();
  return route.fulfill({json:{server_now:new Date(now).toISOString(),round_id:new Date(now-1000).toISOString(),ends_at:new Date(now+(metadataCalls===1?1200:3600000)).toISOString(),featured:{edition:7,image_url:'/api/images/77777777-7777-4777-8777-777777777777',likes:12,captured_at:new Date(now-60000).toISOString()}}});
 });
 await page.route('**/api/images/77777777-7777-4777-8777-777777777777',route=>{imageCalls++;return route.fulfill({contentType:'image/png',body:Buffer.from(jpeg.split(',')[1],'base64')});});
 await page.goto('/');await page.locator('.featured-print').scrollIntoViewIfNeeded();
 await expect.poll(()=>metadataCalls,{timeout:10000}).toBe(2);
 await expect.poll(()=>imageCalls).toBe(1);
 await expect(page.locator('.featured-print')).toContainText('Edition 7');
});
