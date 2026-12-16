import test from 'node:test';
import assert from 'node:assert/strict';
import {collectRange,createSync} from '../frontend/src/services/sync.ts';
import {ApiError} from '../frontend/src/lib/api.ts';
import {MessageStore} from '../frontend/src/core/message-store.ts';
const row=n=>({id:String(n).padStart(3,'0'),chat_id:'a',timestamp:42});
test('short pages with equal timestamps and a live row inside a gap',async()=>{
 const store=new MessageStore(),t=store.open('a');
 store.merge('a',[row(1),row(220)]);
 const all=Array.from({length:250},(_,i)=>row(i+1));
 const result=await collectRange('a','001','001',async path=>{
  const q=new URL(path,'https://example.test').searchParams;
  if(!q.has('beforeId'))return all.slice(-50);
  assert.equal(q.get('localOnly'),'1');
  assert.equal(q.get('beforeTs'),'42');
  store.merge('a',[row(251)]);
  return all.filter(m=>m.id<q.get('beforeId')).slice(-17);
 });
 store.merge('a',result.rows);
 assert.equal(result.rebuild,false);
 assert.equal(t.rows.length,251);
});
test('a stuck cursor rebuilds from the newest page only',async()=>{
 const result=await collectRange('a','001','001',async()=>[row(20)]);
 assert.equal(result.rebuild,true);
 assert.deepEqual(result.rows,[row(20)]);
});
test('one follow-up per burst and no nested retries',async()=>{
 let runs=0;
 const sync=createSync(async()=>{runs++});
 await Promise.all([sync(),sync(),sync()]);
 assert.equal(runs,2);
 for(const [kind,status,count] of [['auth',200,1],['abort',0,1],['http',503,3],['timeout',0,3]]){
  let tries=0;
  const retry=createSync(async()=>{tries++;throw new ApiError(kind,'failure',status)},async()=>{});
  await assert.rejects(retry());
  assert.equal(tries,count);
 }
});
