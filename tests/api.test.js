import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, apiJson, isTransientApiError } from '../frontend/src/lib/api.ts';
import { ViewRequest } from '../frontend/src/lib/view-request.ts';

test('retry a transient GET once and retain the final status and JSON body', async t => {
  const fetch = t.mock.method(globalThis, 'fetch',
    async () => Response.json({error:'Unavailable'}, {status:502}));
  await assert.rejects(apiJson('/api/status'), {
    kind:'http', status:502, message:'Unavailable', body:{error:'Unavailable'}
  });
  assert.equal(fetch.mock.callCount(), 2);
});

test('retry can recover from a network failure', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ok:true}));
  fetch.mock.mockImplementationOnce(async () => { throw new TypeError('offline'); });
  assert.deepEqual(await apiJson('/api/status'), {ok:true});
  assert.equal(fetch.mock.callCount(), 2);
});

test('search, writes and caller-managed retries never retry automatically', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  for (const [url, options] of [['/api/search?q=a'],['/api/chat-options?q='],['/api/config',{method:'POST'}],['/api/status',{retry:false}]]) {
    await assert.rejects(apiJson(url, options), {kind:'network'});
  }
  assert.equal(fetch.mock.callCount(), 4);
});

test('distinguish auth, bad JSON, denial and null responses', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(null));
  for (const [response,kind] of [
    [new Response('<html>login</html>',{headers:{'Content-Type':'text/html'}}),'auth'],
    [new Response(null,{status:401}),'auth'],
    [new Response('broken'),'invalid-response'],
    [Response.json({error:'not enabled'},{status:403}),'http']
  ]) {
    fetch.mock.mockImplementationOnce(async () => response);
    await assert.rejects(apiJson('/api/status'),e=>e instanceof ApiError && e.kind===kind);
  }
  assert.equal(await apiJson('/api/status'),null);
  assert.equal(fetch.mock.callCount(),5);
});

test('timeout also covers the response body and releases the pending request', async t => {
  const fetch=t.mock.method(globalThis,'fetch',async (_, {signal})=>({
    ok:true,status:200,json:()=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>resolve({}),500);
      signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason)},{once:true});
    })
  }));
  await assert.rejects(apiJson('/api/status',{timeoutMs:10,retry:false}),{kind:'timeout'});
  assert.equal(fetch.mock.callCount(),1);
});

test('late responses after A-B-A are rejected even if transport ignores abort', async t => {
  const view=new ViewRequest();
  const a=view.start();
  let resolve;
  t.mock.method(globalThis,'fetch',()=>new Promise(done=>{resolve=done;}));
  const pending=apiJson('/api/chats/a',{signal:a});
  const b=view.start();
  const next=view.start();
  resolve(Response.json({}));
  await assert.rejects(pending,{kind:'abort'});
  assert.ok(a.aborted && b.aborted && !next.aborted);
  view.cancel();
  await assert.rejects(apiJson('/api/chats/a',{signal:next}),{kind:'abort'});
});

test('cancellation during backoff prevents another GET', async t => {
  const caller=new AbortController();
  const fetch=t.mock.method(globalThis,'fetch',async()=>{
    setTimeout(()=>caller.abort(),10);
    return Response.json({}, {status:503});
  });
  await assert.rejects(apiJson('/api/status',{signal:caller.signal}),{kind:'abort'});
  assert.equal(fetch.mock.callCount(),1);
});

test('a late gallery request cannot override a new view', async () => {
  const {createGallery}=await import('../frontend/src/services/gallery.js');
  const state={view:'chat',selectedChatId:'a'};
  const el={requestUpdate(){},updateComplete:Promise.resolve()};
  const app={querySelector:()=>el};
  const pending=[];
  const gallery=createGallery({app,route:state,apiJson:(_, {signal})=>new Promise(resolve=>pending.push({resolve,signal}))});
  const first=gallery.open('media');
  await new Promise(resolve=>setImmediate(resolve));
  const next=gallery.open('links');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pending[0].signal.aborted,true);
  pending[1].resolve(['new']);
  await next;
  pending[0].resolve(['old']);
  await first;
  assert.deepEqual(el.rows,['new']);
  gallery.cancel();
  assert.ok(pending[1].signal.aborted);
});

test('HTTP and reconciliation use the same transient error classification',()=>{
 for(const status of [408,500,502,503,504])
  assert.equal(isTransientApiError(new ApiError('http','temporary',status)),true);
 for(const status of [400,401,403,404,409,429,501])
  assert.equal(isTransientApiError(new ApiError('http','failure',status)),false);
 for(const kind of ['network','timeout','abort','auth','invalid-response'])
  assert.equal(isTransientApiError(new ApiError(kind,'failure')),['network','timeout'].includes(kind));
 assert.equal(isTransientApiError(new Error('unexpected')),false);
});
