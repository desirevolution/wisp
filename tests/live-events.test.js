import test from 'node:test';
import assert from 'node:assert/strict';
import {connectLiveEvents} from '../frontend/src/services/live-events.ts';

test('SSE dispatches once per frame and isolates malformed JSON',t=>{
 const original=globalThis.EventSource;
 let stream,closed=false;
 globalThis.EventSource=class extends EventTarget{
  constructor(){super();stream=this}
  close(){closed=true}
 };
 t.after(()=>{if(original)globalThis.EventSource=original;else delete globalThis.EventSource});
 const seen=[];
 const stop=connectLiveEvents({
  open:()=>seen.push('open'),error:()=>seen.push('error'),
  'parse-error':({type})=>seen.push('invalid '+type),
  message:m=>seen.push(m.id),
  'chat-state':m=>seen.push(m.chat_id)
 });
 stream.dispatchEvent(new Event('open'));
 stream.dispatchEvent(new MessageEvent('message',{data:'{'}));
 stream.dispatchEvent(new MessageEvent('message',{data:'{"id":"one"}'}));
 stream.dispatchEvent(new MessageEvent('chat-state',{data:'{"chat_id":"two"}'}));
 stream.dispatchEvent(new Event('error'));
 stop();
 assert.equal(closed,true);
 assert.deepEqual(seen,['open','invalid message','one','two','error']);
});
