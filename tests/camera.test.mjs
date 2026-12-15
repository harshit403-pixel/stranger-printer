import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCameraSession, momentMessage } from '../lib/camera.mjs';

test('camera switching and dismissal stop tracks, including late permission grants', async () => {
 const pending=[];
 const camera=createCameraSession(constraints=>new Promise(resolve=>pending.push({constraints,resolve})));
 const track=()=>({stopped:0,stop(){this.stopped++;}});
 const rear=track(),front=track(),late=track();
 const stream=t=>({getTracks:()=>[t]});
 const first=camera.open('environment');
 assert.equal(pending[0].constraints.audio,false);
 assert.equal(pending[0].constraints.video.facingMode.ideal,'environment');
 pending[0].resolve(stream(rear)); await first;
 const second=camera.open('user');
 assert.equal(rear.stopped,1);
 pending[1].resolve(stream(front)); await second;
 camera.stop(); assert.equal(front.stopped,1);
 const waiting=camera.open('environment');
 camera.stop(); pending[2].resolve(stream(late));
 assert.equal(await waiting,null);
 assert.equal(late.stopped,1);
});

test('out-of-order camera requests cannot replace the current stream', async () => {
 const pending=[]; let stopped=0;
 const camera=createCameraSession(()=>new Promise(resolve=>pending.push(resolve)));
 const first=camera.open('user'), second=camera.open('environment');
 const current={getTracks:()=>[{stop(){stopped++;}}]};
 pending[1](current); assert.equal(await second,current);
 pending[0]({getTracks:()=>[{stop(){stopped++;}}]});
 assert.equal(await first,null); assert.equal(stopped,1);
 camera.stop(); assert.equal(stopped,2);
});

test('relative moment captions use submission time, with no hardcoded age', () => {
 const captured='2026-12-13T10:00:00.000Z', start=Date.parse(captured);
 assert.match(momentMessage(captured,start+1000),/just now/);
 assert.match(momentMessage(captured,start+60000),/1 minute ago/);
 assert.match(momentMessage(captured,start+180000),/3 minutes ago/);
 assert.match(momentMessage(captured,start+7200000),/2 hours ago/);
 assert.match(momentMessage(captured,start+172800000),/2 days ago/);
 assert.match(momentMessage(captured,start-1000),/just now/);
 assert.match(momentMessage(null,start),/real moment/);
});

test('camera permission rejection can be retried without leaking a stream', async () => {
 let denied=true, stopped=false;
 const camera=createCameraSession(async()=>{
  if (denied) throw new DOMException('Permission denied','NotAllowedError');
  return {getTracks:()=>[{stop(){stopped=true;}}]};
 });
 await assert.rejects(camera.open('user'),e=>e.name==='NotAllowedError');
 denied=false;
 assert.ok(await camera.open('user'));
 camera.stop(); assert.equal(stopped,true);
});
