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
await win.happyDOM.close();
console.log('Store DOM passed: reconnect, missed change and single subscription.');
