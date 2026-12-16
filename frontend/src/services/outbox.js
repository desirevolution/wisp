import {createOutbox} from '../core/outbox.js';
import {outboxStorage} from './outbox-storage.js';
let controller;
export let sessionOutbox=createOutbox({transport:async()=>{throw Error('Account unavailable')}});
export function stopSending(){controller?.abort();controller=null}
export function allowSending(){controller??=new AbortController()}
export function bindOutbox(account){
 sessionOutbox=createOutbox({storage:outboxStorage(account),transport:async entry=>{
 if(!controller)throw Error('Account unavailable');
 const signal=controller.signal;
 let path='send',body,headers={'X-Wisp-Account':account,'X-Wisp-Message-ID':entry.id};
 if(entry.image){path='send-image';body=new FormData();body.append('image',entry.image.file,entry.image.file.name||'image');body.append('caption',entry.text);body.append('reply_to',entry.reply?.message_id||'')}
 else{headers['content-type']='application/json';body=JSON.stringify({text:entry.text,reply_to:entry.reply?.message_id||''})}
 const response=await fetch(`/api/chats/${encodeURIComponent(entry.chatId)}/${path}`,{method:'POST',headers,body,signal});
 const result=await response.json().catch(()=>null);
 if(!response.ok||result?.ok!==true)throw Error(result?.error||'Message could not be sent');
 return result;
}});
}
