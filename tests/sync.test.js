import test from 'node:test';
import assert from 'node:assert/strict';
import {collectRange,createSync,createReadReconciler,createChatRefresh} from '../frontend/src/services/sync.ts';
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

test('requests during the second pass share a paced third pass',async()=>{
 let runs=0;
 const delays=[];
 const sync=createSync(async()=>{
  runs++;
  await Promise.resolve();
  if(runs<3){void sync();void sync()}
 },async ms=>{delays.push(ms)});
 await sync();
 assert.equal(runs,3);
 assert.deepEqual(delays,[250]);
});

test('failed reconciliation keeps reads blocked until automatic recovery',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let attempts=0,ready=0,errors=0;
 const state=createReadReconciler(async()=>{
  if(++attempts<=3)throw new ApiError('network','offline');
 },()=>ready++,()=>errors++);
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 const first=assert.rejects(state.reconcile(),/offline/);
 await settle();
 t.mock.timers.tick(300);await settle();
 t.mock.timers.tick(600);await first;
 assert.equal(errors,1);
 assert.equal(state.canRead(),false);
 t.mock.timers.tick(1999);await settle();
 assert.equal(attempts,3);
 t.mock.timers.tick(1);await settle();
 assert.equal(attempts,4);
 assert.equal(ready,1);
 assert.equal(state.canRead(),true);
});

test('resume supersedes delayed retry, auth and shutdown never retry',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 for(const mode of ['resume','auth','stop']){
  let calls=0;
  const state=createReadReconciler(async()=>{
   if(++calls===1)throw new ApiError(mode==='auth'?'auth':'abort','interrupted');
  },()=>{},()=>{});
  await assert.rejects(state.reconcile());
  assert.equal(state.canRead(),false);
  if(mode==='resume')await state.reconcile();
  if(mode==='stop')state.stop();
  t.mock.timers.tick(60000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,mode==='resume'?2:1);
  assert.equal(state.canRead(),mode==='resume');
 }
});

test('chat refresh coalesces bursts and serializes changes during an active request',async()=>{
 const sources=[],finish=[];
 const refresh=createChatRefresh(sync=>new Promise(resolve=>{sources.push(sync);finish.push(resolve)}));
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 const first=refresh();
 assert.equal(refresh(),first);
 await tick();
 const second=refresh();
 assert.notEqual(second,first);
 assert.equal(refresh(true),second);
 await tick();
 assert.deepEqual(sources,[false]);
 finish[0]();await first;await tick();
 assert.deepEqual(sources,[false,true]);
 const third=refresh();
 assert.equal(refresh(),third);
 finish[1]();await second;await tick();
 assert.deepEqual(sources,[false,true,false]);
 finish[2]();await third;
});

test('a failed chat refresh does not cancel queued or future requests',async()=>{
 let calls=0;
 const refresh=createChatRefresh(async()=>{if(++calls===1)throw Error('offline')});
 const failed=assert.rejects(refresh(),/offline/);
 await Promise.resolve();
 await Promise.all([failed,refresh()]);
 await refresh();
 assert.equal(calls,3);
});
