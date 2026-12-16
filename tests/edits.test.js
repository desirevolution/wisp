import test from 'node:test';
import assert from 'node:assert/strict';
import {MessageStore} from '../frontend/src/core/message-store.ts';

test('edits retain quoted snapshots and only mark earlier quotes',()=>{
 const store=new MessageStore(),chat='edit-test@g.us',t=store.open(chat);
 const original={id:'a',chat_id:chat,body:'old',timestamp:10};
 const reply={id:'reply',chat_id:chat,body:'answer',timestamp:20,reply:{chat_id:chat,message_id:'a',body:'old'}};
 store.merge(chat,[original,reply]);
 const edit={chat_id:chat,message_id:'a',body:'new',edited_at:30000,edit_version:2,edit_history:[{body:'old',original:true}],original_available:true};
 store.change(chat,'a',{edit});
 assert.equal(t.rows[0].body,'new');
 assert.equal(t.rows[0].timestamp,10);
 assert.equal(t.rows[1].reply.body,'old');
 assert.equal(t.rows[1].reply.original_edited,true);
 store.change(chat,'a',{edit:{...edit,body:'stale',edit_version:1}});
 store.merge(chat,[original,{...reply,id:'later',timestamp:40}]);
 assert.equal(t.rows[0].body,'new');
 assert.ok(!t.rows[2].reply.original_edited);
});
test('early edits survive arrival of original and higher server revisions win',()=>{
 const store=new MessageStore(),chat='early-edit@g.us';
 const t=store.open(chat);
 store.change(chat,'a',{edit:{chat_id:chat,message_id:'a',body:'corrected',edited_at:30000,edit_version:1,edit_history:[],original_available:false}});
 const original={id:'a',chat_id:chat,body:'original',timestamp:10};
 store.merge(chat,[original]);
 assert.equal(t.rows[0].body,'corrected');
 store.merge(chat,[{...original,edited:true,body:'newer',edited_at:50000,edit_version:3,edit_history:[{body:'original'}],edit_original_available:true},original]);
 assert.equal(t.rows[0].body,'newer');
 assert.equal(t.rows[0].edit_original_available,true);
 const other=store.open('other');
 store.merge('other',[{...original,chat_id:'other'}]);
 assert.equal(other.rows[0].body,'original');
});
