import assert from 'node:assert/strict';
import test from 'node:test';
import {AppStore} from '../frontend/src/core/app-store.ts';
import {ChatStore} from '../frontend/src/core/chat-store.ts';
import {consumeLaunchTarget} from '../frontend/src/services/launch-target.ts';
import {unreadTabTitle} from '../frontend/src/services/unread.js';

test('partial configuration preserves mirror permissions and changes once', () => {
  const app = new AppStore(true);
  app.applyConfig({mirrorOnly:true,sendEnabled:false,readMode:'devices'});
  let updates=0;
  app.subscribe(()=>updates++);
  app.applyConfig({followNewMessages:true});
  app.applyConfig({followNewMessages:true});
  assert.equal(updates,1);
  assert.equal(app.readMode,'devices');
  assert.equal(app.sendEnabled,false);
  assert.equal(app.mirrorOnly,true);
  assert.equal(app.device.isStandalone,true);
  assert.equal('selectedChatId' in app,false);
});

test('server read boundaries supersede local counts, stale updates and closed chats',()=>{
  const store=new ChatStore();
  store.replace([{id:'a'},{id:'b'}]);
  store.localUnread('a',true);
  assert.equal(store.unread.get('a'),1);
  const pref={chat_id:'a',version:2,unread_sequence:9,read_sequence:6};
  assert.ok(store.applyState(pref));
  store.localUnread('a',true);
  store.localUnread('a');
  assert.equal(unreadTabTitle(store),'(3) Wisp');
  assert.equal(store.applyState({...pref,version:1,read_sequence:9}),false);
  assert.equal(store.unread.get('a'),3);
  store.applyState({...pref,version:3,mute_until:-1});
  assert.equal(unreadTabTitle(store),'Wisp');
  assert.equal(store.unread.get('a'),3);
  store.applyState({...pref,version:4,closed:true});
  assert.deepEqual(store.visibleChats.map(c=>c.id),['b']);
  assert.equal(store.unread.has('a'),false);
  assert.equal('selectedChatId' in store,false);
});

test('live previews order chats, ignore delayed duplicates and retain edited text',()=>{
  const store=new ChatStore();
  store.replace([{id:'a',last_message_at:10},{id:'b',last_message_at:8}]);
  const m={chat_id:'b',id:'m2',timestamp:11,body:'two'};
  assert.ok(store.preview(m));
  store.editPreview('b','m2','updated');
  store.preview(m);
  store.preview({...m,id:'m1',timestamp:7});
  store.preview({...m,id:'m1'});
  store.editPreview('b','m1','old edit');
  assert.equal(store.visibleChats[0].id,'b');
  assert.equal(store.knownChats.get('b').last_body,'updated');
  assert.equal(store.preview({...m,chat_id:'missing'}),false);
  assert.equal(store.unread.size,0);
});

test('fragment targets are decoded once and unrelated URL data survives',()=>{
  const win={location:{href:'https://wisp.test/?lang=de#chat=a%2Bb&message=%252B&x=y'},history:{
    state:{view:'overview'},replaceState(state,_,url){assert.equal(state,this.state);win.location.href=url}
  }};
  assert.deepEqual(consumeLaunchTarget(win),{chat:'a+b',message:'%2B'});
  assert.equal(win.location.href,'https://wisp.test/?lang=de#x=y');
  assert.equal(consumeLaunchTarget(win),null);
});

test('sending permission survives disconnects and mirror mode overrides enabled sending',()=>{
 const app=new AppStore();
 for(const sendEnabled of [false,true]){
  for(const mirrorOnly of [false,true]){
   app.applyConfig({sendEnabled,mirrorOnly});
   for(const state of ['starting','connected','reconnecting','disconnected','connected']){
    app.connection={...app.connection,state};
    assert.equal(app.isConnected,state==='connected');
    assert.equal(app.sendingAllowed,sendEnabled&&!mirrorOnly);
    assert.equal(app.canSend,state==='connected'&&sendEnabled&&!mirrorOnly);
   }
  }
 }
});

test('derived send state follows status refreshes and partial configuration without extra notifications',()=>{
 const app=new AppStore();
 let updates=0;
 app.subscribe(()=>updates++);
 const whatsapp={...app.connection,state:'connected'};
 app.applyStatus({whatsapp,send:{enabled:true}});
 assert.equal(app.canSend,true);
 app.applyConfig({mirrorOnly:true});
 assert.equal(app.canSend,false);
 app.applyStatus({whatsapp,send:{enabled:true}});
 assert.equal(app.canSend,false);
 app.applyConfig({mirrorOnly:false});
 assert.equal(app.canSend,true);
 app.applyStatus({whatsapp});
 assert.equal(app.canSend,false);
 assert.equal(updates,5);
});
