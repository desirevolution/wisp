import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { Store } from '../frontend/src/core/store.ts';
import { StoreController } from '../frontend/src/core/store-controller.ts';

const win = new Window({url:'http://localhost'});
for (const name of ['document','customElements','HTMLElement','Document','CSSStyleSheet','ShadowRoot']) globalThis[name]=win[name];
const {LitElement, html}=await import('lit');
const store=new Store();
let value=0;
class Sample extends LitElement {
  calls=0;
  controller=new StoreController(this,store);
  requestUpdate(...args){this.calls++; super.requestUpdate(...args);}
  render(){return html`${value}`;}
}
customElements.define('store-sample',Sample);
const host=document.createElement('store-sample');
for(let i=0;i<3;i++){
  document.body.append(host);
  await host.updateComplete;
  assert.equal(host.shadowRoot.textContent,String(value));
  host.calls=0;
  value++;
  store.notify();
  assert.equal(host.calls,1);
  await host.updateComplete;
  assert.equal(host.shadowRoot.textContent,String(value));
  host.remove();
  value++;
  store.notify();
  assert.equal(host.calls,1);
}
const replacement=new Store();
document.body.append(host);
host.controller.bind(replacement);
host.controller.bind(replacement);
await host.updateComplete;
host.calls=0;
store.notify();
assert.equal(host.calls,0);
replacement.notify();
assert.equal(host.calls,1);
host.remove();
replacement.notify();
assert.equal(host.calls,1);
// The real sidebar gets data from its store and selection/search from Lit.
globalThis.window=win;
const {ChatStore}=await import('../frontend/src/core/chat-store.ts');
const {createNavigation}=await import('../frontend/src/services/navigation.js');
await import('../frontend/src/components/wisp-chat-list.js');
const chats=new ChatStore(),route={selectedChatId:'a'};
const state={filter:'',searchResults:null};
const nav=createNavigation({state,route,chatStore:chats});
const list=document.createElement('wisp-chat-list');
list.id='chatList';
list.source=chats;
const render=list.render.bind(list);
let renders=0;
list.render=()=>{renders++;return render()};
chats.replace([{id:'a',name:'Ada',type:'private'},{id:'b',name:'Bob',type:'private'}]);
document.body.append(list);
nav.renderChatList();
await list.updateComplete;
assert.equal(list.querySelector('.active').dataset.id,'a');
renders=0;
nav.renderChatList();
nav.renderChatList();
await list.updateComplete;
assert.equal(renders,0,'unchanged navigation must not force a redraw');
const incoming={chat_id:'b',id:'msg',timestamp:100,body:'Hello',type:'chat',from_me:0};
chats.preview(incoming);
chats.localUnread('b',true);
await list.updateComplete;
assert.equal(renders,1,'preview and badge share the same Lit update');
assert.equal(list.querySelector('.unread-count').textContent,'1');
assert.match(list.querySelector('.preview').textContent,/Hello/);
chats.preview(incoming);
await list.updateComplete;
assert.equal(renders,1,'duplicate preview must not redraw');
route.selectedChatId='b';
nav.renderChatList();
await list.updateComplete;
assert.equal(list.querySelector('.active').dataset.id,'b');
state.filter='Ada';
nav.renderChatList();
await list.updateComplete;
assert.equal(list.querySelectorAll('.chat').length,1);
assert.equal(list.querySelector('.chat').dataset.id,'a');
// Expiration is time-driven. No new chat-state event is required.
const clock=Date.now;
try {
  const now=clock();
  Date.now=()=>now;
  chats.applyState({chat_id:'a',version:1,mute_until:Math.floor(now/1000)+5});
  await list.updateComplete;
  assert.ok(list.querySelector('.chat-muted'));
  Date.now=()=>now+6000;
  chats.notify();
  await list.updateComplete;
  assert.equal(list.querySelector('.chat-muted'),null);
} finally { Date.now=clock; }
list.remove();
await win.happyDOM.close();
console.log('Store DOM passed: reconnect, missed change and single subscription.');
