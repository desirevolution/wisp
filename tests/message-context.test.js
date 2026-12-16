import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrafts } from '../frontend/src/core/drafts.js';
import { MessageStore } from '../frontend/src/core/message-store.ts';
import { ALL_EMOJIS } from '../frontend/src/lib/emoji.js';

test('in-memory drafts are isolated per chat and reset without a storage adapter',()=>{
 const drafts=createDrafts();drafts.update('a',{text:'answer',reply:{message_id:'m'}});
 drafts.update('b',{text:'other'});
 assert.equal(drafts.get('a').text,'answer');assert.equal(drafts.get('b').reply,null);
 drafts.update('a',{reply:null});assert.equal(drafts.get('a').text,'answer');
 assert.equal(createDrafts().get('a').text,'');
});
test('reaction snapshots reject late responses and only update their target',()=>{
 const messages=[{id:'m',chat_id:'a',reactions:[{emoji:'👍'}],reaction_version:3},{id:'n',chat_id:'a'}];
 const store=new MessageStore(),t=store.open('a');
 store.merge('a',messages);
 store.change('a','m',{reaction:{reactions:[],version:2}});
 assert.equal(t.byId.get('m'),messages[0]);
 store.change('other','m',{reaction:{reactions:[],version:5}});
 assert.equal(t.byId.get('m'),messages[0]);
 store.change('a','m',{reaction:{reactions:[],version:4}});
 assert.deepEqual(t.byId.get('m').reactions,[]);
 assert.equal(t.byId.get('n'),messages[1]);
});
test('picker exposes the emoji subset including the quick-reaction defaults',()=>{assert.equal(new Set(ALL_EMOJIS).size,33);assert.ok(ALL_EMOJIS.includes('❤️'));assert.ok(!ALL_EMOJIS.includes('🦊'))});
