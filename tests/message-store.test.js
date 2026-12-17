import order from '../internal/store/testdata/message-order.json' with {type:'json'};
import test from 'node:test';
import assert from 'node:assert/strict';
import {MessageStore} from '../frontend/src/core/message-store.ts';

function row(n,chat='a'){return {chat_id:chat,id:String(n),timestamp:n,body:'original'}}
test('active rows are derived once, unique, ordered and scoped to the chat',()=>{
 const store=new MessageStore(), t=store.open('a');
 const ids=['😀','a','A','a0','\uE000','ä','9'];
 store.merge('a',[row(3),...ids.map(id=>({...row(1),id})),row(3),row(2,'other')]);
 assert.deepEqual(t.rows.map(x=>x.id),[...order,'3']);
 const rows=t.rows;
 assert.equal(t.rows,rows);
 assert.equal(rows[0],t.byId.get('9'));
 store.change('a','9',{deleted:true});
 assert.notEqual(t.rows,rows);
 assert.equal(t.rows[1],rows[1]);
});
test('early events coalesce, survive stale snapshots and stay isolated by chat',()=>{
 const store=new MessageStore();
 store.change('a','1',{reaction:{version:3,reactions:[{emoji:'🦊'}]}});
 store.change('a','1',{reaction:{version:1,reactions:[]}});
 store.change('a','1',{media:{media:{ID:'image',Status:'ready',MimeType:{String:'image/jpeg'}}}});
 store.change('a','1',{deleted:true});
 const t=store.open('a');
 store.merge('a',[row(1),{...row(1),reaction_version:2,deleted:false,media_status:'pending'}]);
 assert.equal(t.rows[0].reactions[0].emoji,'🦊');
 assert.equal(t.rows[0].media_id,'image');
 assert.equal(t.rows[0].media_status,'ready');
 assert.ok(t.rows[0].deleted);
 const b=store.open('b');
 store.merge('b',[row(1,'b'),{...row(2,'b'),reply:{message_id:'1',chat_id:'a'}}]);
 assert.ok(!b.rows[0].deleted);
 assert.ok(b.rows[1].reply.deleted);
});
test('early event buffer evicts oldest key after 500 targets',()=>{
 const store=new MessageStore();
 for(let i=0;i<501;i++)store.change('a',String(i),{deleted:true});
 const t=store.open('a');
 store.merge('a',[row(0),row(1),row(500)]);
 assert.ok(!t.rows[0].deleted);
 assert.ok(t.rows[1].deleted&&t.rows[2].deleted);
});
test('inactive previews expire, respect recency and exclude isolated context',()=>{
 let now=0;
 const store=new MessageStore(()=>now);
 for(let i=0;i<10;i++){
   const id=String(i), t=store.open(id);
   store.merge(id,[row(1,id)]);
   t.latest=true;
   store.leave(id);
 }
 store.open('0');store.leave('0');
 store.open('10');
 assert.ok(store.get('0'));
 assert.equal(store.get('1'),undefined);
 store.merge('10',[row(1,'10')]);
 store.leave('10');
 assert.equal(store.get('10'),undefined);
 now=15*60*1000;
 assert.equal(store.open('0').byId.size,0);
});
test('soft limit preserves a reading window, truncated rows remain pageable',()=>{
 const store=new MessageStore(), t=store.open('a');
 t.latest=true;
 store.merge('a',Array.from({length:510},(_,i)=>row(i)));
 assert.equal(t.rows.length,510);
 t.trim(500);
 assert.ok(t.hasOlder);
 assert.equal(t.rows[0].id,'10');
 store.leave('a');
 assert.equal(t.byId.size,50);
 assert.equal(t.rows[0].id,'460');
 store.merge('a',[row(510)]);
 assert.equal(t.rows[0].id,'461');
 assert.equal(t.byId.size,50);
});
test('live deduplication covers unopened chats and stays bounded',()=>{
 const store=new MessageStore();
 assert.equal(store.firstLive('a','1'),true);
 assert.equal(store.firstLive('b','1'),true);
 assert.equal(store.firstLive('a','1'),false);
 for(let i=0;i<500;i++)store.firstLive('c',String(i));
 assert.equal(store.firstLive('a','1'),true);
});
test('a late insert cannot renew an expired preview',()=>{
 let now=0;
 const store=new MessageStore(()=>now);
 store.open('a').latest=true;
 store.merge('a',[row(1)]);
 store.leave('a');
 now=900000;
 store.merge('a',[row(2)]);
 assert.equal(store.get('a'),undefined);
});

test('rebuilding a gap prunes only baseline rows and preserves live arrivals',()=>{
 const store=new MessageStore(),timeline=store.open('a');
 store.merge('a',[row(1),row(2)]);
 const baseline=[...timeline.byId.keys()];
 store.merge('a',[row(4)]);
 const latest=[row(2),row(3)];
 timeline.rebuild(latest,baseline);
 assert.deepEqual(timeline.rows.map(m=>m.id),['2','4']);
 store.merge('a',latest);
 assert.deepEqual(timeline.rows.map(m=>m.id),['2','3','4']);
 assert.equal(timeline.hasOlder,true);
});
