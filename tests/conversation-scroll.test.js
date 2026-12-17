import test from 'node:test';
import assert from 'node:assert/strict';
import {AppStore} from '../frontend/src/core/app-store.ts';
import {createConversation} from '../frontend/src/services/conversation.js';

function setup(t,scrollTop=300){
 const route={selectedChatId:'a',view:'chat'};
 let signal=new AbortController().signal;
 const state={messages:[],scrollMode:'idle'};
 const frames=[];
 const previous=globalThis.requestAnimationFrame;
 globalThis.requestAnimationFrame=fn=>frames.push(fn);
 t.after(()=>{if(previous)globalThis.requestAnimationFrame=previous;else delete globalThis.requestAnimationFrame});
 const events={};
 let top=10;
 const node={dataset:{messageId:'row'},getBoundingClientRect:()=>({top,bottom:top+40})};
 const el={tagName:'WISP-MESSAGE-LIST',dataset:{},scrollTop,scrollHeight:1000,clientHeight:400,
  getBoundingClientRect:()=>({top:0}),querySelectorAll:()=>[node],
  addEventListener:(name,fn)=>{events[name]=fn}};
 const appStore=new AppStore();
 appStore.connection={...appStore.connection,state:"connected"};
 const view=createConversation({route,state,chatSignal:()=>signal,app:{querySelector:q=>q==='#messages'?el:null},
  messages:new Map(),appStore});
 view.wireMessageList();
 return {el,state,route,frames,events,appStore,refresh:view.refreshMessages,move:y=>{top=y},reopen:()=>{signal=new AbortController().signal}};
}

test('follow holds the same message offset when reading older messages',async t=>{
 const x=setup(t);
 const update=x.refresh();
 x.move(72);
 assert.equal(await update,true);
 assert.equal(x.el.scrollTop,362);
});
test('preserve and prepend retain the anchor even near the bottom',async t=>{
 const x=setup(t,590);
 const update=x.refresh('preserve');
 x.move(20);await update;
 assert.equal(x.el.scrollTop,600);
 x.state.scrollMode='prepend';
 const media=x.refresh();
 x.move(35);await media;
 assert.equal(x.el.scrollTop,615);
});
test('follow stays at the bottom and late frames ignore a reopened chat',async t=>{
 const x=setup(t,590);
 await x.refresh();
 assert.equal(x.el.scrollTop,1000);
 x.reopen();x.el.scrollTop=140;
 x.frames.shift()();
 assert.equal(x.el.scrollTop,140);
});
test('bottom jumps from history after a timeline reset',async t=>{
 const x=setup(t);
 await x.refresh('bottom');
 assert.equal(x.el.scrollTop,1000);
});
test('a replaced chat session or gallery prevents a stale scroll adjustment',async t=>{
 const x=setup(t);
 const pending=x.refresh();
 x.move(95);x.reopen();
 assert.equal(await pending,false);
 const second=x.refresh('bottom');
 x.route.view='gallery';
 assert.equal(await second,false);
 assert.equal(x.el.scrollTop,300);
});
test('explicit scroll input during rendering takes precedence',async t=>{
 const x=setup(t,590);
 const pending=x.refresh();
 x.events.wheel();x.el.scrollTop=240;
 await pending;
 assert.equal(x.el.scrollTop,240);
});

test('message list reads the current timeline, group and send state on every refresh',async t=>{
 const x=setup(t);
 x.state.activeTimeline={hasOlder:true};
 x.state.listedChat={type:'group'};
 x.appStore.applyConfig({sendEnabled:true});
 await x.refresh();
 assert.equal(x.el.hasOlder,true);
 assert.equal(x.el.isGroup,true);
 assert.equal(x.el.sendEnabled,true);
 x.state.activeTimeline={hasOlder:false};
 x.state.listedChat={type:'private'};
 x.appStore.applyConfig({mirrorOnly:true});
 await x.refresh();
 assert.equal(x.el.hasOlder,false);
 assert.equal(x.el.isGroup,false);
 assert.equal(x.el.sendEnabled,false);
});
