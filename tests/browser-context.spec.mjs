// Run after npm run build. Optional browser dependency: npm install --no-save playwright
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.WISP_PLAYWRIGHT_MODULE || 'playwright');
const root = resolve('public'), sent = [], reacted = [], imageSent = [];
let failSend = false, failReaction = false, mirror = false, switchRows = false, mediaDemo = false;
const chat = 'g@g.us', other = 'h@g.us';
const messages = [
 {id:'m1',chat_id:chat,body:'Treffen wir uns morgen um 18 Uhr?',sender_name:'Arthur',type:'chat',timestamp:1790760000,from_me:0,reactions:[],reaction_version:0},
 {id:'m2',chat_id:chat,body:'Ja, das passt!',type:'chat',timestamp:1790760030,from_me:1,reactions:[],reply:{message_id:'m1',chat_id:chat,sender_name:'Arthur',body:'Treffen wir uns morgen um 18 Uhr?',type:'chat'}},
 {id:'m3',chat_id:chat,body:'Antwort mit nicht verfügbarem Original',type:'chat',timestamp:1790760050,from_me:0,reply:{message_id:'missing',chat_id:chat,sender_name:'Bea',body:'Alte Frage',type:'chat'},reactions:[{actor_id:'me',from_me:true,actor_name:'You',emoji:'🦊',timestamp_ms:1},{actor_id:'bea',from_me:false,actor_name:'Bea',emoji:'🦊',timestamp_ms:1}],reaction_version:1},
];
const server = createServer(async (req,res) => {
 const url=new URL(req.url,'http://local');
 const json=(data,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data))};
 if(url.pathname==='/outside-wisp'){res.writeHead(200,{'content-type':'text/html'});res.end('<h1>Outside Wisp</h1>');return}
 const captionImage=/^\/api\/media\/caption-(\d+)x(\d+)$/.exec(url.pathname);
 if(captionImage){res.writeHead(200,{'content-type':'image/svg+xml'});res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="${captionImage[1]}" height="${captionImage[2]}"><rect width="100%" height="100%" fill="#238b88"/></svg>`);return}
 if(url.pathname==='/api/media/demo-portrait'){res.writeHead(200,{'content-type':'image/svg+xml'});res.end('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="800"><rect width="200" height="800" fill="#238b88"/></svg>');return}
 if(url.pathname==='/api/status')return json({whatsapp:{state:'connected',account:'a'.repeat(64)},send:{enabled:!mirror}});
 if(url.pathname==='/api/config')return json({sendEnabled:!mirror,mirrorOnly:mirror,followNewMessages:false});
 if(url.pathname==='/api/search')return json({chats:[{id:chat,name:'Gruppe',type:'group'}],messages:[{...messages[0],chat_name:'Gruppe'}]});
 if(url.pathname.endsWith('/media')||url.pathname.endsWith('/links'))return json([]);
 if(url.pathname==='/api/chats')return json([{id:chat,name:'Gruppe',type:'group',last_message_at:1790760050,last_body:'Antwort'},{id:other,name:'Andere Gruppe',type:'group',last_message_at:1790760000,last_body:'Hallo'}]);
 const parts=decodeURIComponent(url.pathname).split('/');
 if(parts[1]==='api'&&parts[2]==='chats'){
  if(parts[4]==='send-image'){
   let raw='';for await(const data of req)raw+=data;imageSent.push(raw);
   return failSend?json({error:'Test image send failure'},502):json({ok:true,id:'sent-image'});
  }
  if(parts[4]==='send'){
   let raw='';for await(const data of req)raw+=data;sent.push({chat:parts[3],...JSON.parse(raw)});
   return failSend?json({error:'Test send failure'},502):json({ok:true,id:'sent'});
  }
  if(parts[4]==='edits'||parts[4]==='deletions')return json([]);
  if(parts[4]==='reactions')return json(messages.map(m=>({chat_id:chat,message_id:m.id,reactions:m.reactions,version:m.reaction_version||0})));
  if(parts[4]==='messages'&&parts[6]==='reactions'){
   let raw='';for await(const data of req)raw+=data;const {emoji}=JSON.parse(raw);reacted.push({id:parts[5],emoji});
   if(failReaction)return json({error:'Test reaction failure'},502);
   const m=messages.find(m=>m.id===parts[5]);m.reactions=m.reactions.filter(r=>!r.from_me);if(emoji)m.reactions.push({actor_id:'me',from_me:true,emoji,actor_name:'You'});m.reaction_version=(m.reaction_version||0)+1;
   return json({ok:true,chat_id:chat,message_id:m.id,reactions:m.reactions,version:m.reaction_version});
  }
  if(parts[4]==='messages'&&parts[6]==='context')return parts[5]==='missing'?json({error:'Message not found'},404):json(messages);
  if(parts[4]==='messages'&&mediaDemo&&parts[3]===other)return json(url.searchParams.has('beforeTs')?[]:[{id:'known-portrait',chat_id:other,type:'image',has_media:1,media_id:'known-portrait',media_status:'pending',media_width:600,media_height:1200,timestamp:1790763980,from_me:0,reactions:[]},{id:'known-landscape',chat_id:other,type:'image',has_media:1,media_id:'known-landscape',media_status:'pending',media_width:1600,media_height:900,timestamp:1790763990,from_me:0,reactions:[]},{id:'portrait-message',chat_id:other,sender_name:'Demo',sender_id:'demo',body:'Portrait image',type:'image',has_media:1,media_id:'demo-portrait',media_status:'ready',timestamp:1790764000,from_me:0,reactions:[]},{id:'after-portrait',chat_id:other,body:'This message must not move when the image finishes loading.',type:'chat',timestamp:1790764010,from_me:1,reactions:[]}]);
  if(parts[4]==='messages'&&switchRows)return json(Array.from({length:60},(_,i)=>({id:`${parts[3]}-${i}`,chat_id:parts[3],sender_id:'demo',sender_name:'Demo',body:`Message ${i}: a longer conversation to check scrolling during chat switching.`,type:'chat',timestamp:1790760000+i*60,from_me:i%2,reactions:[]})).filter(m=>!url.searchParams.has('beforeTs')||m.timestamp<Number(url.searchParams.get('beforeTs'))).slice(-Number(url.searchParams.get('limit')||50)));
  if(parts[4]==='messages')return json(parts[3]===chat?messages:[{id:'h1',chat_id:other,body:'Hallo',type:'chat',timestamp:1790760000,from_me:0,reactions:[]}]);
 }
 try {const file=resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));if(!file.startsWith(root+'/'))throw new Error();const data=await readFile(file);res.writeHead(200,{'content-type':({'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'}[extname(file)]||'application/octet-stream')});res.end(data)}catch{res.writeHead(404);res.end()}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
const base=`http://127.0.0.1:${server.address().port}`;
async function pageFor(options,{previous=false}={}){
 const context=await browser.newContext({serviceWorkers:'block',...options});
 await context.addInitScript(()=>{window.EventSource=class extends EventTarget{constructor(){super();window.testEvents=this;setTimeout(()=>this.dispatchEvent(new Event('open')),20)}close(){}}});
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 if(previous)await page.goto(base+'/outside-wisp');
 await page.goto(base);await page.evaluate(()=>window.startHistoryLength=history.length);await page.locator(`[data-id="${chat}"]`).click();await page.locator(switchRows?'[data-message-id="g@g.us-59"]':'[data-message-id="m1"]').waitFor();return {context,page,errors};
}
try{
 browser=await chromium.launch({headless:true,...(process.env.WISP_CHROME?{executablePath:process.env.WISP_CHROME}:{})});
 if(!process.env.WISP_SWITCH_ONLY){
 for (const width of [393,1366]) {
   const p = await browser.newPage({viewport:{width,height:873},isMobile:width===393,hasTouch:width===393,serviceWorkers:'block'});
   p.setDefaultTimeout(4000);
   await p.addInitScript(()=>{window.EventSource=class extends EventTarget{close(){}}});
   const self={id:'9988@lid',type:'private',name:'Alex',is_self:true,self_phone:'49123'};
   const rows=[self,{id:'123@s.whatsapp.net',type:'private',name:'You'}];
   await p.route('**/api/chats',r=>r.fulfill({json:rows}));
   await p.route('**/api/chat-options?*',r=>r.fulfill({json:rows}));
   await p.route('**/api/search?*',r=>r.fulfill({json:{chats: r.request().url().includes('Alex')?[self]:[],messages:[]}}));
   await p.route('**/api/chats/*/messages*',r=>r.fulfill({json:[]}));
   await p.goto(base);
   const item = p.locator('[data-id="9988@lid"]');
   assert.equal(await item.locator('.chat-name-text').innerText(),'You');
   assert.equal(await p.locator('.chat-avatar svg').count(),1);
   await p.locator('#newChatBtn').click();
   for (const q of ['Alex','+49 123','You']) {
     await p.locator('#chatPicker input').fill(q);
     await p.locator('.chat-option b').getByText('You (Message yourself)',{exact:true}).waitFor();
   }
   await p.locator('.picker-back').click();
   for (const q of ['Alex','+49 123','You']) {
     const done=p.waitForResponse(r=>r.url().includes('/api/search?'));
     await p.locator('#search').fill(q);
     await done;
     await item.locator('.chat-name-text').getByText('You',{exact:true}).waitFor();
     assert.equal(await item.count(),1);
   }
   await item.click();
   await p.locator('#conversationTitle').getByText('You',{exact:true}).waitFor();
   await p.close();
 }
 console.log('Self chat: label, avatar, original name, phone, picker and search passed');
 // CSS pixels. Reduced heights simulate the space left by the software keyboard.
 const mobileCases = [[320,640],[360,800],[393,873],[412,915],[430,932],
   [360,400],[393,450],[412,500],[360,380],[390,340],[701,768],[800,360],[801,768]];
 const responsive = await pageFor({viewport:{width:393,height:873},isMobile:true,hasTouch:true});
 const mobilePage = responsive.page;
 for (const [width,height] of mobileCases) {
   await mobilePage.setViewportSize({width,height});
   assert.equal(await mobilePage.locator('.sidebar').isVisible(),width>800,'sidebar at '+width);
   await mobilePage.fill('#composerInput','Text line\n'.repeat(7)+':s');
   for (const selector of ['#emojiComplete','#emojiPicker']) {
     if (selector==='#emojiPicker') await mobilePage.click('#emojiBtn');
     const menu=mobilePage.locator(selector);
     await menu.waitFor({timeout:3000});
     await mobilePage.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
     const bad=await menu.evaluate(el=>{
       const checks=[el,document.querySelector('#composerInput'),document.querySelector('#messages'),...document.querySelectorAll('.composer > button')];
       return checks.filter(node=>{
         const r=node.getBoundingClientRect();
         return r.width && (r.left<0 || r.right>innerWidth+1 || r.top<0 || r.bottom>innerHeight+1 ||
           node.scrollWidth>node.clientWidth+1 || (node.matches('button') && (r.width<44 || r.height<44)));
       }).map(node=>[node.id||node.className,node.scrollWidth,node.clientWidth,node.getBoundingClientRect().top]);
     });
     assert.deepEqual(bad,[],width+'x'+height+' '+selector+' '+bad);
   }
   await mobilePage.click('#emojiBtn');
   await mobilePage.fill('#composerInput','');
 }
 assert.deepEqual(responsive.errors,[]);
 await responsive.context.close();
 console.log('Responsive composer, emoji picker and autocomplete passed at '+mobileCases.length+' sizes');
 const launch=await browser.newPage({serviceWorkers:'block'});
 await launch.addInitScript(()=>{window.EventSource=class extends EventTarget{close(){}}});
 for(const link of ['/?chat=g%40g.us&message=m1','/?keep=1#chat=g%40g.us&message=m1']){
   await launch.goto(base+link);
   await launch.locator('[data-message-id="m1"]').waitFor();
   assert.equal(launch.url(),base+(link.includes('keep')?'/?keep=1':'/'));
   await launch.locator('#settingsBtn').click();
   await launch.locator('#settings').waitFor();
   await launch.goBack();
   await launch.locator('#settings').waitFor({state:'hidden'});
   assert.equal(await launch.locator('#conversationTitle').textContent(),'Gruppe');
   await launch.goForward();
   await launch.locator('#settings').waitFor();
   await launch.goBack();
   await launch.locator('#settings').waitFor({state:'hidden'});
 }
 await launch.close();
 console.log('P3 links and settings history passed');
 const {context,page,errors}=await pageFor({viewport:{width:1200,height:850}});
 const row=id=>page.locator(`[data-message-id="${id}"]`).locator('..').locator('..');
 await row('m1').hover();await row('m1').getByRole('button',{name:'Message actions',exact:true}).click();await page.getByRole('button',{name:'Reply',exact:true}).click();
 await page.locator('.reply-draft').waitFor();await page.locator('#composerInput').fill('Entwurf A');
 await page.locator(`[data-id="${other}"]`).click();await page.locator('#composerInput').fill('Entwurf B');
 assert.equal(await page.locator(`[data-id="${chat}"] .preview`).innerText(),'Draft: Entwurf A');
 assert.equal(await page.locator('.chat.active .draft-label').count(),0);
 await page.locator(`[data-id="${chat}"]`).click();await page.waitForFunction(()=>!document.querySelector('#app').classList.contains('chat-preparing'));assert.equal(await page.locator('#composerInput').inputValue(),'Entwurf A');assert.ok(await page.locator('.reply-draft').isVisible());
 await page.locator('#composerInput').press('Escape');assert.equal(await page.locator('.reply-draft').count(),0);assert.equal(await page.locator('#composerInput').inputValue(),'Entwurf A');
 await row('m1').hover();await row('m1').getByRole('button',{name:'Message actions',exact:true}).click();await page.getByRole('button',{name:'Reply',exact:true}).click();
 // Escape from the emoji trigger or grid only closes the picker, preserving the reply and text.
 for(const focus of ['trigger','grid','input']){
  await page.locator('#emojiBtn').click();await page.locator('#emojiPicker:not([hidden])').waitFor();
  if(focus==='grid')await page.locator('#emojiPicker wisp-emoji-picker button').first().focus();
  if(focus==='input')await page.locator('#composerInput').focus();
  await page.keyboard.press('Escape');await page.waitForFunction(()=>document.querySelector('#emojiPicker').hidden);
  assert.equal(await page.locator('#composerInput').inputValue(),'Entwurf A');assert.ok(await page.locator('.reply-draft').isVisible());
 }
 failSend=true;await page.locator('#sendBtn').click();await page.getByText('Test send failure',{exact:true}).waitFor();assert.equal(await page.locator('.reply-draft').count(),0);assert.equal(await page.locator('#composerInput').inputValue(),'');
 failSend=false;await page.getByRole('button',{name:'Retry send',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.outbox-status.failed'));assert.equal(sent.at(-1).reply_to,'m1');assert.equal(await page.locator('.reply-draft').count(),0);
 await row('m1').hover();await row('m1').getByRole('button',{name:'React to message',exact:true}).click();await page.locator('.message-popover:popover-open').waitFor();
 assert.equal(await page.locator('.message-popover .popover-close').isVisible(),false);
 assert.equal(await page.locator('.message-popover .emoji-grid button').count(),33);
 await page.locator('#conversationTitle').click();await page.waitForFunction(()=>!document.querySelector('.message-popover'));
 await row('m1').hover();await row('m1').getByRole('button',{name:'React to message',exact:true}).click();await page.locator('.message-popover:popover-open').waitFor();
 await page.locator('.message-popover').getByRole('button',{name:'thumbsup',exact:true}).click();await row('m1').locator('.reaction-chips').waitFor();assert.equal(reacted.at(-1).emoji,'👍');
 await row('m1').getByRole('button',{name:'React to message',exact:true}).click();await page.locator('.message-popover').getByRole('button',{name:'thumbsup',exact:true}).first().click();await page.waitForFunction(()=>!document.querySelector('[data-message-id="m1"]')?.parentElement.querySelector('.reaction-chips'));assert.equal(reacted.at(-1).emoji,'');
 await row('m3').locator('.reaction-chips button').click();await page.getByRole('button',{name:'Remove',exact:true}).click();assert.equal(reacted.at(-1).emoji,'');
 await row('m3').locator('.reaction-chips button').click();assert.equal(await page.locator('.message-popover .popover-close').isVisible(),false);await page.locator('.message-popover').press('Escape');await page.waitForFunction(()=>!document.querySelector('.message-popover'));
 await row('m3').locator('.quoted-message').click();await page.getByText('Original message is not available.',{exact:true}).waitFor();assert.equal(await page.locator('#conversationTitle').textContent(),'Gruppe');
 await row('m2').locator('.quoted-message').click();assert.ok(await page.locator('[data-message-id="m1"]').evaluate(el=>el.classList.contains('highlight')));
 failReaction=true;await row('m1').hover();await row('m1').getByRole('button',{name:'React to message',exact:true}).click();await page.locator('.message-popover').getByRole('button',{name:'heart',exact:true}).click();await page.getByText('Test reaction failure',{exact:true}).waitFor();assert.equal(await row('m1').locator('.reaction-chips').count(),0);failReaction=false;
 await page.locator('#composerInput').fill('persist on reload');await page.reload();await page.locator(`[data-id="${chat}"]`).click();await page.locator('#composerInput').waitFor();assert.equal(await page.locator('#composerInput').inputValue(),'persist on reload');
 // Real layout checks: actions center on the bubble, not the reaction chips.
 for(const id of ['m1','m2','m3']){
  const bubble=await page.locator(`[data-message-id="${id}"]`).boundingBox();
  const actions=await row(id).locator('.message-actions').boundingBox();
  assert.ok(Math.abs(bubble.y+bubble.height/2-actions.y-actions.height/2)<1.5,`actions not centered on ${id}`);
 }
 const textBox=await page.locator('[data-message-id="m2"] .message-text').boundingBox();
 const timeBox=await page.locator('[data-message-id="m2"] .inline-time').boundingBox();
 const bubbleBox=await page.locator('[data-message-id="m2"]').boundingBox();
 assert.ok(timeBox.y>textBox.y,'time should be visually below text');
 assert.ok(timeBox.x>=textBox.x+textBox.width+5,'short message time must share the line');
 assert.ok(timeBox.y+timeBox.height<=bubbleBox.y+bubbleBox.height+.5,'time must stay inside bubble');
 // The actual browser handles multipart image drafts as well as JSON text sends.
 await row('m1').hover();await row('m1').getByRole('button',{name:'Message actions',exact:true}).click();await page.getByRole('button',{name:'Reply',exact:true}).click();
 await page.locator('#composerInput').fill('My image caption');
 await page.locator('#imageFile').setInputFiles({name:'pixel.png',mimeType:'image/png',buffer:await readFile('tests/fixtures/pixel.png')});
 await page.locator('.image-draft').waitFor();
 failSend=true;await page.locator('#sendBtn').click();await page.getByText('Test image send failure',{exact:true}).waitFor();
 assert.equal(await page.locator('.image-draft').count(),0);assert.equal(await page.locator('.reply-draft').count(),0);
 assert.equal(await page.locator('#composerInput').inputValue(),'');
 failSend=false;await page.getByRole('button',{name:'Retry send',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.outbox-status.failed'));
 assert.ok(imageSent.at(-1).includes('My image caption'));assert.ok(imageSent.at(-1).includes('m1'));
 assert.equal(await page.locator('#composerInput').inputValue(),'');

 // UI refresh regressions: focus and draft survive live shell updates.
 await page.locator('#composerInput').fill('Stable draft');
 await page.locator('#composerInput').focus();
 await page.locator('#composerInput').evaluate(el=>{window.savedComposer=el});
 await page.evaluate(()=>window.testEvents.dispatchEvent(new MessageEvent('connection',{data:JSON.stringify({state:'connected',syncing:true})})));
 assert.ok(await page.locator('#composerInput').evaluate(el=>el===window.savedComposer&&el===document.activeElement));
 assert.equal(await page.locator('#composerInput').inputValue(),'Stable draft');
 // Keyboard resize persists on reload.
 await page.locator('#sidebarResize').focus();await page.locator('#sidebarResize').press('ArrowRight');
 const sidebarWidth=await page.locator('.sidebar').evaluate(el=>Math.round(el.getBoundingClientRect().width));
 assert.equal(sidebarWidth,370);
 await page.reload();await page.locator('#sidebarResize').waitFor();
 assert.equal(await page.locator('.sidebar').evaluate(el=>Math.round(el.getBoundingClientRect().width)),sidebarWidth);
 const initialHistoryLength=await page.evaluate(()=>history.length);
 // Back always returns to the chat selection; chat switches share one history entry.
 await page.locator('#search').fill('Treffen');await page.locator('.search-hit').waitFor();
 await page.locator('.search-hit').click();await page.locator('[data-message-id="m1"]').waitFor();
 assert.equal(await page.locator('#search').inputValue(),'');
 await page.getByRole('button',{name:'Back to chats',exact:true}).click();
 await page.getByText('Select a chat',{exact:true}).waitFor();
 assert.equal(await page.locator('#search').inputValue(),'');assert.equal(await page.locator('.search-hit').count(),0);
 assert.equal(await page.evaluate(()=>history.length),initialHistoryLength);
 await page.locator('#settingsBtn').click();await page.getByRole('dialog',{name:'Settings',exact:true}).waitFor();
 await page.getByRole('button',{name:'Close settings',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#settings').hidden);
 await page.locator(`[data-id="${chat}"]`).first().click();
 const galleryDraft=await page.locator('#composerInput').inputValue();
 await page.locator('#mediaBtn').click();await page.locator('#gallery').waitFor();
 await page.getByRole('button',{name:'Back to chat',exact:true}).click();
 await page.locator('#composerInput').waitFor();assert.equal(await page.locator('#gallery').isVisible(),false);
 assert.equal(await page.locator('#conversationTitle').textContent(),'Gruppe');assert.equal(await page.locator('#composerInput').inputValue(),galleryDraft);
 await page.locator('#mediaBtn').click();await page.locator('#gallery').waitFor();
 await page.locator('.gallery-tabs').getByRole('button',{name:'Links',exact:true}).click();
 assert.equal(await page.evaluate(()=>history.state.kind),'links');
 await page.goBack();await page.locator('#composerInput').waitFor();
 await page.goForward();await page.locator('#gallery').waitFor();assert.equal(await page.locator('.gallery-tabs button.active').textContent(),'Links');
 await page.reload();await page.locator('#gallery').waitFor();assert.equal(await page.locator('.gallery-tabs button.active').textContent(),'Links');
 await page.goBack();await page.locator('#composerInput').waitFor();
 await page.getByRole('button',{name:'Back to chats',exact:true}).click();await page.getByText('Select a chat',{exact:true}).waitFor();
 await page.locator(`[data-id="${chat}"]`).first().click();
 await page.waitForFunction(()=>document.activeElement?.id==='composerInput'&&!document.querySelector('.message-skeleton'));
 await page.locator('#composerInput').press('Escape');
 assert.ok(await page.locator('.chat.keyboard-selected').evaluate(el=>el===document.activeElement));
 await page.locator('.chat.keyboard-selected').press('Enter');
 await page.waitForFunction(()=>document.activeElement?.id==='composerInput');
 // Fill history with live messages, then deliberately read away from the bottom.
 await page.evaluate(({chat,timestamp})=>{for(let i=0;i<40;i++)window.testEvents.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({id:`long-${i}`,chat_id:chat,body:`Reading anchor message ${i}`,sender_id:'reader',sender_name:'Arthur',type:'chat',timestamp:timestamp+i+100,from_me:0,reactions:[]})}))},{chat,timestamp:messages[0].timestamp});
 await page.locator('[data-message-id="long-39"]').waitFor();
 await page.locator('#messages').evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel'));el.scrollTop=350;el.dispatchEvent(new Event('scroll'))});
 const readingTop=await page.locator('#messages').evaluate(el=>el.scrollTop);
 // A release event must not refresh unrelated chat lists or steal focus.
 await page.evaluate(async () => {
   const list = document.querySelector('#chatList');
   await list.updateComplete;
   const update = list.requestUpdate;
   let requests = 0;
   list.requestUpdate = function(...args) { requests++; return update.apply(this,args); };
   try {
     window.testEvents.dispatchEvent(new MessageEvent('update',{data:JSON.stringify({available:true,latest:'v2.3.1'})}));
     await Promise.resolve();
     if (requests) throw new Error('Release notification refreshed chat list');
   } finally { list.requestUpdate = update; }
 });
 await page.locator('#updateNotice').filter({hasText:'v2.3.1'}).waitFor({timeout:3000});
 assert.equal(await page.locator('#messages').evaluate(el=>el.scrollTop),readingTop);
 await page.evaluate(()=>window.testEvents.dispatchEvent(new MessageEvent('update',{data:JSON.stringify({available:false})})));
 await page.evaluate(({chat,timestamp})=>window.testEvents.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({id:'new-while-reading',chat_id:chat,body:'New incoming',type:'chat',timestamp,from_me:0,reactions:[]})})),{chat,timestamp:messages[0].timestamp+1000});
 await page.locator('[data-message-id="new-while-reading"]').waitFor();
 assert.ok(Math.abs(await page.locator('#messages').evaluate(el=>el.scrollTop)-readingTop)<2,JSON.stringify({readingTop,current:await page.locator('#messages').evaluate(el=>el.scrollTop)}));
 assert.ok((await page.locator('#newMessages').textContent()).includes('new message'));
 await page.evaluate(()=>window.testEvents.dispatchEvent(new MessageEvent('connection',{data:JSON.stringify({state:'disconnected'})})));
 await page.locator('.conversation-title').getByText('WhatsApp disconnected').waitFor();
 assert.equal(await page.locator('#messages').isVisible(),true);
 assert.equal(await page.locator('#composer').isVisible(),false);
 assert.ok(Math.abs(await page.locator('#messages').evaluate(el=>el.scrollTop)-readingTop)<2);
 await page.evaluate(()=>window.testEvents.dispatchEvent(new MessageEvent('connection',{data:JSON.stringify({state:'connected'})})));
 await page.locator('#composer').waitFor();
 assert.ok(Math.abs(await page.locator('#messages').evaluate(el=>el.scrollTop)-readingTop)<2,JSON.stringify({readingTop,current:await page.locator('#messages').evaluate(el=>el.scrollTop)}));
 assert.equal(await page.locator('#composerInput').inputValue(),'Stable draft');
 await page.locator('#composerInput').fill('one\ntwo\nthree\nfour\nfive\nsix\nseven');
 assert.ok(await page.locator('#composerInput').evaluate(el=>el.clientHeight<=120&&el.scrollHeight>el.clientHeight));
 await page.locator('#composerInput').fill('Stable draft');
 if(process.env.WISP_DESKTOP_SCREENSHOT)await page.screenshot({path:process.env.WISP_DESKTOP_SCREENSHOT});
 assert.deepEqual(errors,[]);await context.close();console.log('Desktop: reply, image drafts/send/failure, reactions, context and layout checks passed');
 const mobile=await pageFor({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 const mr=mobile.page.locator('[data-message-id="m3"]').locator('..').locator('..');
 const hold=async(page,row)=>{
  await page.waitForFunction(()=>!document.querySelector('#app').classList.contains('chat-preparing')&&!document.querySelector('#app').classList.contains('chat-revealing'));
  const target=row.locator('.message-text').last();await target.scrollIntoViewIfNeeded();const box=await target.boundingBox();
  const touch=await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width/2,y:box.y+box.height/2}]});
  await page.waitForTimeout(520);
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await touch.detach();
  await page.locator('.message-sheet:popover-open').waitFor();
 };

 assert.equal(await mr.locator('.message-actions').isVisible(),false);
 await hold(mobile.page,mr);await mobile.page.locator('.message-sheet:popover-open').waitFor();
 const box=await mobile.page.locator('.message-sheet-content').boundingBox();assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=390&&Math.abs(box.y+box.height-844)<2,JSON.stringify(box));
 assert.ok((await mobile.page.locator('.sheet-message-preview').textContent()).includes('Antwort mit nicht verfügbarem Original'));
 assert.equal(await mobile.page.getByRole('button',{name:'React',exact:true}).count(),0);
 if(process.env.WISP_SHEET_SCREENSHOT)await mobile.page.screenshot({path:process.env.WISP_SHEET_SCREENSHOT});
 // Reactions are one tap away; clicking the selected reaction again removes it.
 await mobile.page.locator('.message-sheet').getByRole('button',{name:'thumbsup',exact:true}).last().click();
 await mobile.page.waitForFunction(()=>!document.querySelector('.message-popover'));assert.equal(reacted.at(-1).emoji,'👍');
 await hold(mobile.page,mr);await mobile.page.locator('.message-sheet button[aria-pressed="true"]').last().click();
 await mobile.page.waitForFunction(()=>!document.querySelector('.message-popover'));assert.equal(reacted.at(-1).emoji,'');
 await hold(mobile.page,mr);
 await mobile.page.getByRole('button',{name:'More message actions',exact:true}).click();
 await mobile.page.getByRole('button',{name:'Reply',exact:true}).click();
 await mobile.page.locator('.reply-draft').waitFor();assert.equal(await mobile.page.locator('.message-sheet').count(),0);
 await mobile.page.locator('#emojiBtn').click();await mobile.page.locator('#emojiPicker:not([hidden])').waitFor();
 await mobile.page.keyboard.press('Escape');await mobile.page.waitForFunction(()=>document.querySelector('#emojiPicker').hidden);assert.ok(await mobile.page.locator('.reply-draft').isVisible());
 await mobile.page.locator('#mediaBtn').click();await mobile.page.locator('#gallery').waitFor();
 await mobile.page.getByRole('button',{name:'Back to chat',exact:true}).click();await mobile.page.locator('#composerInput').waitFor();
 assert.equal(await mobile.page.locator('#conversationTitle').textContent(),'Gruppe');assert.ok(await mobile.page.locator('.reply-draft').isVisible());
 await mobile.page.locator('#mediaBtn').click();await mobile.page.locator('#gallery').waitFor();await mobile.page.goBack();await mobile.page.locator('#composerInput').waitFor();
 const mobileHistoryAfterGallery=await mobile.page.evaluate(()=>history.length);
 await mobile.page.locator('#composerInput').press('Escape');
 await hold(mobile.page,mr);
 await mobile.page.locator('.message-sheet-backdrop').click({position:{x:5,y:5}});await mobile.page.waitForFunction(()=>!document.querySelector('.message-popover'));
 await hold(mobile.page,mr);

 await mobile.page.locator('.message-popover').press('Escape');
 await mobile.page.waitForFunction(()=>!document.querySelector('.message-popover'));
 await mobile.page.locator('#composerInput').fill('Mobile line');await mobile.page.locator('#composerInput').press('Enter');
 assert.equal(await mobile.page.locator('#composerInput').inputValue(),'Mobile line\n');
 // A long press with the editor focused opens the sheet on the first hold.
 // Simulate the viewport expansion/scroll that a software keyboard causes;
 // browser emulation does not provide an actual Android keyboard.
 await mobile.page.locator('#composerInput').focus();
 await hold(mobile.page,mr);
 await mobile.page.locator('.message-sheet:popover-open').waitFor();
 await mobile.page.evaluate(()=>{window.dispatchEvent(new Event('resize'));document.querySelector('#messages').dispatchEvent(new Event('scroll'))});
 await mobile.page.locator('.message-sheet:popover-open').waitFor();
 assert.equal(await mobile.page.locator('#composerInput').evaluate(el=>el===document.activeElement),false);
 await mobile.page.locator('.message-sheet').getByRole('button',{name:'Close',exact:true}).click();
 // Native camera selection uses the existing preview, never automatic sending.
 const camera=mobile.page.getByRole('button',{name:'Take photo',exact:true});
 assert.equal(await camera.isVisible(),true);
 const chooserPromise=mobile.page.waitForEvent('filechooser');await camera.click();
 const chooser=await chooserPromise;
 assert.equal(await chooser.element().getAttribute('capture'),'environment');
 const beforeCameraSend=imageSent.length;
 await chooser.setFiles({name:'camera.jpg',mimeType:'image/jpeg',buffer:Buffer.from([0xff,0xd8,0xff,0xd9])});
 await mobile.page.locator('.image-draft').waitFor();
 assert.equal(imageSent.length,beforeCameraSend);
 assert.equal(await mobile.page.locator('#composerInput').inputValue(),'Mobile line\n');
 await mobile.page.getByRole('button',{name:'Remove image',exact:true}).click();
 // Large native camera captures are resized before preview/upload. A held send
 // visibly stays in progress and cannot be submitted twice.
 const cameraPhoto=await mobile.page.evaluate(async()=>{
   const canvas=document.createElement('canvas');canvas.width=3200;canvas.height=2400;
   const ctx=canvas.getContext('2d'),gradient=ctx.createLinearGradient(0,0,3200,2400);
   gradient.addColorStop(0,'#036');gradient.addColorStop(1,'#fd6');ctx.fillStyle=gradient;ctx.fillRect(0,0,3200,2400);
   return canvas.toDataURL('image/jpeg',.98).split(',')[1];
 });
 const cameraBytes=Buffer.from(cameraPhoto,'base64');
 await mobile.page.locator('#cameraFile').setInputFiles({name:'large-camera.jpg',mimeType:'image/jpeg',buffer:cameraBytes});
 await mobile.page.waitForFunction(()=>{const el=document.querySelector('.image-draft img');return el?.complete&&el.naturalWidth===2048&&el.naturalHeight===1536});
 const optimizedSize=await mobile.page.locator('#composer').evaluate(el=>el.draft.image.file.size);
 assert.ok(optimizedSize<cameraBytes.length,'Camera optimization must reduce the upload size');
 const cameraPreview=await mobile.page.locator('.image-draft img').boundingBox();
 assert.ok(Math.abs(cameraPreview.width/cameraPreview.height-4/3)<.02,'Camera preview must use its actual aspect ratio');
 let releaseCameraSend;
 const cameraGate=new Promise(resolve=>{releaseCameraSend=resolve});
 await mobile.page.route('**/send-image',async route=>{await cameraGate;await route.continue()});
 await mobile.page.locator('#sendBtn').click();
 await mobile.page.locator('.outbox-status').waitFor();
 assert.equal(await mobile.page.locator('#composerInput').isDisabled(),false);assert.equal(await mobile.page.locator('.image-draft').count(),0);
 const cameraResponse=mobile.page.waitForResponse(r=>r.url().endsWith('/send-image'));releaseCameraSend();await cameraResponse;await mobile.page.waitForFunction(()=>!document.querySelector('.outbox-status'));
 await mobile.page.unroute('**/send-image');
 assert.equal(await mobile.page.locator('#composerInput').inputValue(),'');
 console.log(`Camera photo: ${cameraBytes.length} -> ${optimizedSize} bytes; 3200x2400 -> 2048x1536; held send remains visible`);
 await mobile.page.locator('#composerInput').fill('Mobile line\n');
 await hold(mobile.page,mr);await mobile.page.locator('.message-popover').waitFor();
 await mobile.page.locator('.message-sheet').getByRole('button',{name:'Close',exact:true}).click();await mobile.page.waitForFunction(()=>!document.querySelector('.message-popover'));
 assert.equal(await mobile.page.evaluate(()=>history.length),mobileHistoryAfterGallery,'Message actions must not add history entries');
 assert.equal(await mobile.page.evaluate(()=>history.state.view),'chat');
 assert.equal(await mobile.page.locator('#composerInput').inputValue(),'Mobile line\n');
 await mobile.page.locator('#composerInput').fill('');await mobile.page.locator('#composerInput').blur();
 if(process.env.WISP_SCREENSHOT)await mobile.page.screenshot({path:process.env.WISP_SCREENSHOT});
 await mobile.page.getByRole('button',{name:'Back to chats',exact:true}).click();await mobile.page.locator('.sidebar').waitFor();
 await mobile.page.locator(`[data-id="${chat}"]`).click();
 await mobile.page.setViewportSize({width:320,height:480});
 await hold(mobile.page,mr);await mobile.page.locator('.message-sheet-content').waitFor();
 const smallBox=await mobile.page.locator('.message-sheet-content').boundingBox();assert.ok(smallBox.x>=0&&smallBox.y>=0&&smallBox.x+smallBox.width<=320&&smallBox.y+smallBox.height<=481);
 await mobile.page.getByRole('button',{name:'More message actions',exact:true}).click();
 const replyBox=await mobile.page.getByRole('button',{name:'Reply',exact:true}).boundingBox();assert.ok(replyBox.y>=0&&replyBox.y+replyBox.height<=480);
 await mobile.page.locator('.message-sheet').press('Escape');
 assert.deepEqual(mobile.errors,[]);await mobile.context.close();console.log('Mobile: bottom sheet, preview, direct reactions/removal, reply, backdrop/Escape/Close, direct Back-to-chats and Enter passed');
 mirror=true;const readonly=await pageFor({viewport:{width:1100,height:800}});assert.ok(await readonly.page.locator('.message-more-action').count()>0);assert.equal(await readonly.page.locator('[aria-label="Reply to message"],[aria-label="React to message"]').count(),0);assert.equal(await readonly.page.locator('#composer').isVisible(),false);await readonly.context.close();console.log('Mirror mode: send actions hidden');

 }
 // Browser/PWA navigation: overview -> chat -> image, without raw-media
 // navigation or accumulating an entry for every chat switch.
 switchRows=false;mirror=false;
 const nav=await pageFor({viewport:{width:1200,height:844},isMobile:true,hasTouch:true},{previous:true});
 const np=nav.page,navLength=await np.evaluate(()=>history.length);
 const navPhoto={id:'nav-photo',chat_id:chat,type:'image',body:'Navigation portrait',has_media:1,media_id:'demo-portrait',media_status:'ready',media_width:200,media_height:800,timestamp:1790760060,from_me:0,reactions:[]};
 await np.route('**/api/chats/g%40g.us/messages?limit=50',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([...messages,navPhoto])}));
 await np.reload();await np.locator('[data-message-id="nav-photo"]').waitFor();
 assert.equal(await np.evaluate(()=>history.length),navLength,'Chat reload must not add another history entry');
 await np.locator(`[data-id="${other}"]`).click();await np.locator('[data-message-id="h1"]').waitFor();
 assert.equal(await np.evaluate(()=>history.length),navLength,'Chat switches replace the chat history entry');
 await np.setViewportSize({width:390,height:844});
 await np.goBack();await np.waitForFunction(()=>history.state.view==='overview'&&!document.querySelector('#app').classList.contains('open'));await np.locator('.sidebar').waitFor();
 await np.goForward();await np.locator('[data-message-id="h1"]').waitFor();
 await np.goBack();await np.waitForFunction(()=>history.state.view==='overview'&&!document.querySelector('#app').classList.contains('open'));await np.locator('.sidebar').waitFor();
 await np.locator(`[data-id="${chat}"]`).click();await np.locator('[data-message-id="nav-photo"]').waitFor();
 const navImage=np.locator('[data-message-id="nav-photo"] .media-frame');
 const imageChatTop=await np.locator('#messages').evaluate(el=>el.scrollTop);
 await navImage.click();await np.locator('#imageViewer:not([hidden])').waitFor();
 assert.equal(nav.context.pages().length,1,'An image must not open a new browser/PWA tab');
 assert.equal(np.url(),base+'/','Image viewing must stay inside Wisp');
 assert.equal(await np.evaluate(()=>history.state.view),'image');
 await np.reload();await np.locator('#imageViewer:not([hidden])').waitFor();
 await np.goBack();await np.waitForFunction(()=>document.querySelector('#imageViewer').hidden);
 assert.equal(await np.locator('#conversationTitle').textContent(),'Gruppe');
 assert.ok(Math.abs(await np.locator('#messages').evaluate(el=>el.scrollTop)-imageChatTop)<2,'Returning from the image must preserve chat position');
 await np.goForward();await np.locator('#imageViewer:not([hidden])').waitFor();
 await np.getByRole('button',{name:'Back to chat',exact:true}).click();
 await np.waitForFunction(()=>document.querySelector('#imageViewer').hidden);
 await navImage.click();await np.locator('#imageViewer:not([hidden])').waitFor();
 await np.locator('#back').press('Escape');await np.waitForFunction(()=>document.querySelector('#imageViewer').hidden);
 // Native clicks on the open image/background can leave focus on body.
 // Escape must work without first focusing the header Back button.
 await np.setViewportSize({width:1200,height:844});
 for(const focus of ['image','background','body','search']){
  await navImage.click();await np.locator('#imageViewer:not([hidden])').waitFor();
  if(focus==='image')await np.locator('#imageViewer img').click();
  if(focus==='background')await np.locator('.image-viewer-stage').click({position:{x:4,y:4}});
  if(focus==='body')await np.evaluate(()=>document.activeElement?.blur());
  if(focus==='search')await np.locator('#search').focus();
  await np.keyboard.press('Escape');await np.waitForFunction(()=>document.querySelector('#imageViewer').hidden,null,{timeout:3000});
  assert.equal(await np.locator('#conversationTitle').textContent(),'Gruppe');
 }
 // A native chat menu has priority over the underlying image page.
 await navImage.click();await np.locator('#imageViewer:not([hidden])').waitFor();
 await np.getByRole('button',{name:'Chat menu',exact:true}).click();await np.locator('dialog[open]').waitFor();
 await np.keyboard.press('Escape');await np.waitForFunction(()=>!document.querySelector('dialog[open]'));
 assert.equal(await np.locator('#imageViewer').isVisible(),true);
 await np.keyboard.press('Escape');await np.waitForFunction(()=>document.querySelector('#imageViewer').hidden);
 // The nonmodal new-chat picker also closes before the image underneath it.
 await navImage.click();await np.locator('#imageViewer:not([hidden])').waitFor();
 await np.getByRole('button',{name:'New chat',exact:true}).click();await np.locator('#chatPicker').waitFor();
 await np.keyboard.press('Escape');await np.waitForFunction(()=>document.querySelector('#chatPicker').hidden);
 assert.equal(await np.locator('#imageViewer').isVisible(),true);
 await np.keyboard.press('Escape');await np.waitForFunction(()=>document.querySelector('#imageViewer').hidden);
 // Desktop keeps the chat list active while the image fills the right pane.
 await navImage.click();await np.locator('#imageViewer:not([hidden])').waitFor();
 await np.setViewportSize({width:1200,height:844});
 const {viewerBounds,sidebarBounds}=await np.evaluate(async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const rect=selector=>{const b=document.querySelector(selector).getBoundingClientRect();return {x:b.x,width:b.width}};return {viewerBounds:rect('#imageViewer'),sidebarBounds:rect('.sidebar')}});
 assert.ok(viewerBounds.x>=sidebarBounds.x+sidebarBounds.width,JSON.stringify({viewerBounds,sidebarBounds}));
 // The retained (inert) composer must not create an implicit second column.
 for (const width of [390,1200]) {
  await np.setViewportSize({width,height:844});
  for (const [imageWidth,imageHeight] of [[200,800],[1600,400],[600,600]]) {
   const bounds=await np.evaluate(async({imageWidth,imageHeight})=>{
    const img=document.querySelector('#imageViewer img');
    img.src='data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${imageWidth}" height="${imageHeight}"><rect width="100%" height="100%" fill="#238b88"/></svg>`);
    await img.decode();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const rect=selector=>{const b=document.querySelector(selector).getBoundingClientRect();return {left:b.left,right:b.right,width:b.width}};
    return {pane:rect('.conversation'),header:rect('.conversation-top'),viewer:rect('#imageViewer'),columns:getComputedStyle(document.querySelector('.conversation')).gridTemplateColumns};
   },{imageWidth,imageHeight});
   for (const part of ['header','viewer']) {
    assert.ok(Math.abs(bounds[part].left-bounds.pane.left)<1&&Math.abs(bounds[part].right-bounds.pane.right)<1,JSON.stringify({width,imageWidth,imageHeight,part,...bounds}));
   }
  }
 }
 await np.setViewportSize({width:1200,height:844});
 assert.equal(await np.locator('#imageViewer').evaluate(el=>el.tagName),'SECTION');
 assert.equal(await np.locator('dialog[open]').count(),0);
 assert.equal(await np.locator('.sidebar').evaluate(el=>el.inert),false);
 assert.equal(await np.getByRole('button',{name:'Back to chat',exact:true}).evaluate(el=>Boolean(el.closest('.conversation-top'))),true);
 await np.locator(`[data-id="${other}"]`).click();await np.locator('[data-message-id="h1"]').waitFor();
 await np.waitForFunction(other=>history.state.view==='chat'&&history.state.chatId===other,other);
 await np.setViewportSize({width:390,height:844});

 await np.goBack();await np.waitForFunction(()=>history.state.view==='overview'&&!document.querySelector('#app').classList.contains('open'));await np.locator('.sidebar').waitFor();
 await np.goBack();await np.getByRole('heading',{name:'Outside Wisp'}).waitFor();
 assert.deepEqual(nav.errors,[]);await nav.context.close();
 console.log('Browser/PWA Back: image -> chat -> overview -> previous site; Forward, reload, close/Escape and single chat entry passed');

 // Cached chat refresh must preserve the position reached while the request is pending.
 mirror=false;switchRows=true;
 const switching=await pageFor({viewport:{width:1200,height:850}});
 const sp=switching.page;
 const waitBottom=()=>sp.waitForFunction(()=>{const el=document.querySelector('#messages');return el.scrollHeight-el.scrollTop-el.clientHeight<2});
 await waitBottom();
 await sp.locator('#messages').evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel'));el.scrollTop=600;el.dispatchEvent(new Event('scroll'))});
 await sp.locator(`[data-id="${other}"]`).click();await sp.locator('[data-message-id="h@g.us-59"]').waitFor();await waitBottom();
 let finishRefresh;
 const pendingRefresh=new Promise(done=>{finishRefresh=done});
 await sp.route('**/api/chats/g%40g.us/messages?limit=50',async route=>{await pendingRefresh;await route.continue()});
 await sp.locator(`[data-id="${chat}"]`).click();await sp.locator('[data-message-id="g@g.us-59"]').waitFor();
 await sp.waitForFunction(()=>document.querySelector('#messages').scrollTop>500&&document.querySelector('#messages').scrollTop<700);
 // Change position after the cached page is shown, before the refresh completes.
 await sp.locator('#messages').evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel'));el.scrollTop=1100;el.dispatchEvent(new Event('scroll'));window.switchFrames=[];window.recordSwitch=true;const record=()=>{if(!window.recordSwitch)return;window.switchFrames.push({top:el.scrollTop,skeleton:Boolean(el.querySelector('.message-skeleton'))});requestAnimationFrame(record)};requestAnimationFrame(record)});
 const loaded=sp.waitForResponse(response=>response.url().includes('/api/chats/g%40g.us/messages?limit=50'));
 finishRefresh();await loaded;
 await sp.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
 const frames=await sp.evaluate(()=>{window.recordSwitch=false;return window.switchFrames});
 assert.ok(frames.length>0);assert.ok(frames.every(frame=>!frame.skeleton&&Math.abs(frame.top-1100)<2),JSON.stringify(frames));
 await sp.unroute('**/api/chats/g%40g.us/messages?limit=50');
 const loadHistory=async page=>{
  await page.locator('#messages').evaluate(el=>el.dispatchEvent(new CustomEvent('load-older')));
  await page.locator('[data-message-id="g@g.us-0"]').waitFor();
 };
 await loadHistory(sp);
 const olderRow=sp.locator('[data-message-id="g@g.us-4"]');
 await olderRow.evaluate(el=>el.scrollIntoView({block:'start'}));
 const top=await olderRow.evaluate(el=>el.getBoundingClientRect().top);
 await sp.locator(`[data-id="${other}"]`).click();
 await sp.locator('[data-message-id="h@g.us-59"]').waitFor();
 const lookup=sp.waitForRequest(req=>req.url().includes('/messages/g%40g.us-')&&req.url().endsWith('/context'));
 await sp.locator(`[data-id="${chat}"]`).click();
 await lookup;
 await olderRow.waitFor();
 await sp.waitForFunction(()=>!document.querySelector('#app').classList.contains('chat-preparing'));
 assert.ok(Math.abs((await olderRow.evaluate(el=>el.getBoundingClientRect().top))-top)<2);
 assert.equal(await sp.locator('[data-message-id^="g@g.us-"]').count(),60);
 console.log('Older reading position restored beyond the 50-message cache');
 assert.deepEqual(switching.errors,[]);await switching.context.close();console.log('Chat switching: cached refresh preserves the live reading position without loading frames');

 // A successful image POST must reveal its message even without an SSE event,
 // then keep following late media layout. Uploads completed in another chat
 // must never pull that chat away from its reading position.
 const uploaded=await pageFor({viewport:{width:1200,height:850}}),up=uploaded.page;
 await loadHistory(up);
 const photo={id:'photo-scroll',chat_id:chat,from_me:1,type:'image',body:'Uploaded photo',has_media:1,media_id:'demo-portrait',media_status:'ready',media_width:200,media_height:800,timestamp:1790770000,reactions:[]};
 await up.route('**/api/status',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({version:'v1.2.3',whatsapp:{state:'connected',account:'a'.repeat(64)},send:{enabled:true},update:{current:'v1.2.3',latest:'v1.3.0',url:'https://github.com/desirevolution/wisp/releases/tag/v1.3.0',available:true,comparable:true,checkedAt:1790760000000}})}));
 await up.getByRole('button',{name:'Open settings',exact:true}).click();
 await up.getByText('Wisp v1.2.3',{exact:true}).waitFor();
 await up.locator('.app-version').getByRole('link',{name:'View release'}).waitFor();
 await up.getByRole('button',{name:'Close settings',exact:true}).click();
 await up.locator('#updateNotice').waitFor();
 await up.route('**/messages/photo-scroll/context',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([photo])}));
 await up.route('**/send-image',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,id:photo.id})}));
 let showPhoto;const photoGate=new Promise(resolve=>{showPhoto=resolve});
 await up.route('**/api/media/demo-portrait',async route=>{await photoGate;await route.continue()});
 await up.locator('#imageFile').setInputFiles({name:'photo.png',mimeType:'image/png',buffer:await readFile('tests/fixtures/pixel.png')});
 await up.locator('#messages').evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel'));el.scrollTop=600;el.dispatchEvent(new Event('scroll'))});
 await up.locator('#sendBtn').click();
 await up.locator('[data-message-id="photo-scroll"]').waitFor();
 await up.waitForFunction(()=>{const el=document.querySelector('#messages');return el.scrollHeight-el.scrollTop-el.clientHeight<2});
 assert.equal(await up.locator('[data-message-id="g@g.us-0"]').count(),1,'Context merge must retain loaded history');
 showPhoto();await up.locator('[data-message-id="photo-scroll"] .media-loaded').waitFor();
 await up.waitForFunction(()=>{const el=document.querySelector('#messages');return el.scrollHeight-el.scrollTop-el.clientHeight<2});
 await up.unroute('**/send-image');
 let finishOther;const otherGate=new Promise(resolve=>{finishOther=resolve});
 await up.route('**/send-image',async route=>{await otherGate;await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,id:'late-photo'})})});
 await up.locator('#imageFile').setInputFiles({name:'photo.png',mimeType:'image/png',buffer:await readFile('tests/fixtures/pixel.png')});
 await up.locator('#sendBtn').click();
 await up.locator(`[data-id="${other}"]`).click();await up.locator('[data-message-id="h@g.us-59"]').waitFor();
 await up.locator('#messages').evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel'));el.scrollTop=600;el.dispatchEvent(new Event('scroll'))});
 const otherTop=await up.locator('#messages').evaluate(el=>el.scrollTop);
 const lateResponse=up.waitForResponse(response=>response.url().endsWith('/send-image'));
 finishOther();await lateResponse;await up.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.ok(Math.abs(await up.locator('#messages').evaluate(el=>el.scrollTop)-otherTop)<2);
 assert.deepEqual(uploaded.errors,[]);await uploaded.context.close();
 console.log('Release settings/update notice and successful image scroll: no SSE, late image, retained history and cross-chat guard passed');

 // Stage an uncached media chat: first text/layout, then independently loaded image.
 mediaDemo=true;
 const staged=await pageFor({viewport:{width:1200,height:850}}),mp=staged.page;
 let releaseBackend,releaseImage;
 const backendGate=new Promise(done=>{releaseBackend=done}),imageGate=new Promise(done=>{releaseImage=done});
 await mp.route('**/api/chats/h%40g.us/messages?limit=50',async route=>{await backendGate;await route.continue()});
 await mp.route('**/api/media/demo-portrait',async route=>{await imageGate;await route.continue()});
 await mp.waitForFunction(()=>!document.querySelector('#app').classList.contains('chat-preparing')&&!document.querySelector('#app').classList.contains('chat-revealing'));
 await mp.evaluate(()=>{window.presentationFrames=[];window.recordPresentation=true;window.revealStarts=0;document.querySelector('#messages').addEventListener('animationstart',e=>{if(e.target.id==='messages'&&e.animationName==='chat-message-enter')window.revealStarts++});const sample=()=>{if(!window.recordPresentation)return;const list=document.querySelector('#messages'),loader=document.querySelector('#chatLoading');window.presentationFrames.push({time:performance.now(),title:document.querySelector('#conversationTitle').textContent,preparing:document.querySelector('#app').classList.contains('chat-preparing'),visibility:getComputedStyle(list).visibility,opacity:Number(getComputedStyle(list).opacity),loading:!loader.hidden,disabled:document.querySelector('#composerInput').disabled,bottom:list.scrollHeight-list.scrollTop-list.clientHeight});requestAnimationFrame(sample)};requestAnimationFrame(sample)});
 await mp.locator(`[data-id="${other}"]`).click();await mp.locator('#chatLoading').waitFor();
 assert.equal(await mp.locator('#composerInput').isDisabled(),true);
 assert.equal(await mp.locator('#messages').evaluate(el=>getComputedStyle(el).visibility),'hidden');
 await mp.locator('#search').focus();
 releaseBackend();
 await mp.locator('[data-message-id="portrait-message"]').waitFor();
 await mp.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
 await mp.waitForFunction(()=>!document.querySelector('#app').classList.contains('chat-revealing')&&getComputedStyle(document.querySelector('#messages')).opacity==='1');
 const presentation=await mp.evaluate(()=>{window.recordPresentation=false;return window.presentationFrames.filter(frame=>frame.title==='Andere Gruppe')});
 const waiting=presentation.filter(frame=>frame.preparing),revealed=presentation.find(frame=>!frame.preparing);
 assert.ok(waiting.length>0&&revealed,JSON.stringify(presentation));
 assert.ok(waiting.some(f=>!f.loading)&&waiting.some(f=>f.loading));
 assert.ok(waiting.find(f=>f.loading).time-waiting[0].time>=110,JSON.stringify(waiting));
 assert.ok(waiting.every(frame=>frame.visibility==='hidden'&&frame.opacity===0&&frame.disabled),JSON.stringify(presentation));
 assert.ok(presentation.filter(frame=>!frame.preparing).every(frame=>frame.visibility==='visible'&&!frame.loading&&frame.bottom<2));
 assert.ok(presentation.some(frame=>!frame.preparing&&frame.opacity>0&&frame.opacity<1),'Prepared messages must fade in through intermediate opacity values');
 assert.equal(await mp.evaluate(()=>window.revealStarts),1);
 const image=mp.locator('[data-message-id="portrait-message"] img'),frame=mp.locator('[data-message-id="portrait-message"] .media-frame');
 assert.equal(await image.evaluate(el=>el.complete),false,'Chat must reveal without waiting for the image');
 assert.equal(await mp.evaluate(()=>document.activeElement.id),'search','Ready chat must not steal focus after the user returns to search');
 const knownPortrait=await mp.locator('[data-message-id="known-portrait"] .media-frame').boundingBox(),knownLandscape=await mp.locator('[data-message-id="known-landscape"] .media-frame').boundingBox();
 assert.ok(Math.abs(knownPortrait.width/knownPortrait.height-.5)<.01,JSON.stringify(knownPortrait));
 assert.ok(Math.abs(knownLandscape.width/knownLandscape.height-16/9)<.01,JSON.stringify(knownLandscape));
 assert.ok(knownPortrait.width<knownLandscape.width,'Initial pending frames must follow their own intrinsic sizes');
 const beforeImage=await frame.boundingBox(),beforeTail=await mp.locator('[data-message-id="after-portrait"]').boundingBox();
 releaseImage();await mp.locator('[data-message-id="portrait-message"] .media-loaded').waitFor();
 const afterImage=await frame.boundingBox(),afterTail=await mp.locator('[data-message-id="after-portrait"]').boundingBox();
 assert.ok(Math.abs(beforeImage.width/beforeImage.height-1.5)<.01,'Missing metadata starts with the temporary fallback');
 assert.ok(Math.abs(afterImage.width/afterImage.height-.25)<.01,'Unknown frame must resolve to the decoded portrait aspect ratio');
 assert.ok(Math.abs(afterTail.y-beforeTail.y)<2,'Resolving the frame must preserve the reading position at the bottom');
 assert.equal(await image.evaluate(el=>getComputedStyle(el).objectFit),'contain');
 if(process.env.WISP_PREPARED_SCREENSHOT)await mp.screenshot({path:process.env.WISP_PREPARED_SCREENSHOT});
 for(const status of ['pending','failed','ready']){
   await mp.evaluate(({other,status})=>window.testEvents.dispatchEvent(new MessageEvent('media',{data:JSON.stringify({chatId:other,messageId:'portrait-message',status})})),{other,status});
   if(status==='ready')await mp.locator('[data-message-id="portrait-message"] .media-loaded').waitFor();
   else await mp.locator('[data-message-id="portrait-message"] .media-placeholder').waitFor();
   const transitioned=await frame.boundingBox();
   assert.equal(transitioned.width,afterImage.width,`Width changed for media status ${status}`);
   assert.equal(transitioned.height,afterImage.height,`Height changed for media status ${status}`);
 }

 assert.equal(await mp.evaluate(()=>window.revealStarts),1,'Media events must not replay the chat entrance');
 // Later visits use the learned portrait ratio immediately.
 await mp.locator(`[data-id="${chat}"]`).click();await mp.locator('[data-message-id="g@g.us-59"]').waitFor();
 await mp.locator(`[data-id="${other}"]`).click();await mp.locator('[data-message-id="portrait-message"]').waitFor();
 await mp.waitForFunction(()=>!document.querySelector('#app').classList.contains('chat-revealing'));
 assert.equal(await mp.evaluate(()=>window.revealStarts),1,'Cached visits skip the entrance');
 const learned=await frame.boundingBox();assert.ok(Math.abs(learned.width/learned.height-.25)<.01,JSON.stringify(learned));
 // Latest selection wins; an older preparation and response cannot reveal over it.
 await mp.evaluate(({chat,other})=>{document.querySelector(`[data-id="${chat}"]`).click();document.querySelector(`[data-id="${other}"]`).click();document.querySelector(`[data-id="${chat}"]`).click()},{chat,other});
 await mp.locator('[data-message-id="g@g.us-59"]').waitFor();
 assert.equal(await mp.locator('#conversationTitle').textContent(),'Gruppe');
 assert.equal(await mp.locator('[data-message-id="portrait-message"]').count(),0);
 assert.equal(await mp.locator('#chatLoading').isVisible(),false);

 // Back and fetch failures must not expose partial content or leave input active.
 await mp.getByRole('button',{name:'Back to chats',exact:true}).click();
 await mp.getByText('Select a chat',{exact:true}).waitFor();
 await mp.evaluate(({chat,other})=>{document.querySelector(`[data-id="${other}"]`).click();document.querySelector('#back').click()},{chat,other});
 await mp.evaluate(()=>new Promise(done=>setTimeout(done,200)));
 assert.equal(await mp.locator('#chatLoading').isVisible(),false);
 await mp.getByText('Select a chat',{exact:true}).waitFor();
 // An uncached failure has a stable retry surface rather than revealing an empty chat.
 const failureContext=await browser.newContext({viewport:{width:1000,height:800},serviceWorkers:'block'});
 const failurePage=await failureContext.newPage();
 await failureContext.addInitScript(()=>{window.EventSource=class extends EventTarget{close(){}}});
 let attempts=0; // Initial GET and its automatic retry both fail.
 await failurePage.route('**/api/chats/h%40g.us/messages?limit=50',route=>{if(++attempts<=2){return route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:'Demo load failure'})})}return route.continue()});
 await failurePage.goto(base);await failurePage.locator(`[data-id="${other}"]`).click();
 await failurePage.getByRole('button',{name:'Try again',exact:true}).waitFor();
 assert.equal(attempts,2);
 assert.equal(await failurePage.locator('#composerInput').isDisabled(),true);
 assert.equal(await failurePage.locator('#messages').evaluate(el=>getComputedStyle(el).visibility),'hidden');
 // A fast response must reveal without waiting for a minimum-duration timer.
 await failurePage.evaluate(()=>{
   const schedule=window.setTimeout;
   window.setTimeout=(fn,ms,...args)=>schedule(fn,ms>=100&&ms<=150?5000:ms,...args);
   window.loaderShown=false;
   const loader=document.querySelector('#chatLoading');
   const button=loader.querySelector('button');
   button.click();
   new MutationObserver(()=>{if(!loader.hidden)window.loaderShown=true}).observe(loader,{attributes:true,attributeFilter:['hidden']});
 });
 await failurePage.locator('[data-message-id="portrait-message"]').waitFor({timeout:2500});
 assert.equal(await failurePage.evaluate(()=>window.loaderShown),false);
 assert.equal(await failurePage.locator('#composerInput').isDisabled(),false);
 await failureContext.close();
 // Resolving an unknown image above an older reading position preserves the
 // first visible message, including when browser scroll anchoring also runs.
 const anchorBefore=await mp.evaluate(async()=>{
   const list=document.createElement('wisp-message-list');list.id='anchor-regression-list';list.className='messages';
   list.style.cssText='position:fixed;inset:0 auto auto 0;width:400px;height:240px;overflow:auto;z-index:9999';
   list.chatId='anchor-test';list.hasSelection=true;
   const base={chat_id:'anchor-test',timestamp:1790764000,type:'chat',from_me:0,reactions:[]};
   list.messages=[{...base,id:'anchor-media',type:'image',has_media:1,media_id:'anchor-portrait',media_status:'pending'},...Array.from({length:25},(_,i)=>({...base,id:`anchor-${i}`,body:`Reading message ${i}`}))];
   document.body.append(list);await list.updateComplete;list.scrollTop=500;
   const top=list.getBoundingClientRect().top;
   const anchor=[...list.querySelectorAll('[data-message-id]')].find(el=>el.getBoundingClientRect().bottom>top);
   const before={id:anchor.dataset.messageId,top:anchor.getBoundingClientRect().top};
   list.messages=list.messages.map(m=>m.id==='anchor-media'?{...m,media_id:'demo-portrait',media_status:'ready'}:m);
   await list.updateComplete;list.querySelector('img').loading='eager';
   return before;
 });
 await mp.locator('#anchor-regression-list .media-loaded').waitFor();
 const anchorAfter=await mp.locator(`#anchor-regression-list [data-message-id="${anchorBefore.id}"]`).boundingBox();
 assert.ok(Math.abs(anchorAfter.y-anchorBefore.top)<2,JSON.stringify({anchorBefore,anchorAfter}));
 await mp.locator('#anchor-regression-list').evaluate(el=>el.remove());
 assert.deepEqual(staged.errors,[]);await staged.context.close();
 console.log('Prepared chat: delayed loading indicator, hidden layout, disabled input, stable delayed image, learned ratio and latest selection passed');
 // The same prepared reveal runs on mobile; reduced motion skips it on both sizes.
 for(const width of [1200,390])for(const reducedMotion of ['no-preference','reduce']){
  const transition=await pageFor({viewport:{width,height:850},reducedMotion,isMobile:width<701,hasTouch:width<701}),tp=transition.page;
  await tp.waitForFunction(()=>!document.querySelector('#app').classList.contains('chat-preparing')&&!document.querySelector('#app').classList.contains('chat-revealing'));
  if(width<701){await tp.getByRole('button',{name:'Back to chats',exact:true}).click();await tp.locator('.sidebar').waitFor()}
  await tp.evaluate(()=>{window.fadeSamples=[];window.sampleFade=true;const sample=()=>{if(!window.sampleFade)return;const list=document.querySelector('#messages');window.fadeSamples.push({preparing:document.querySelector('#app').classList.contains('chat-preparing'),opacity:Number(getComputedStyle(list).opacity),animation:getComputedStyle(list).animationName});requestAnimationFrame(sample)};requestAnimationFrame(sample)});
  // Watch the fade from before the click: the reveal ends the moment
  // chat-revealing is removed, so sampling only afterwards always misses it.
  const fadeWatch=reducedMotion==='no-preference'
    ?tp.waitForFunction(()=>{const list=document.querySelector('#messages');if(!list)return false;const cs=getComputedStyle(list);return cs.animationName==='chat-message-enter'&&Number(cs.opacity)>0&&Number(cs.opacity)<1},null,{timeout:8000}).then(()=>true).catch(()=>false)
    :null;
  await tp.locator(`[data-id="${other}"]`).click();await tp.locator('[data-message-id="portrait-message"]').waitFor();
  await tp.waitForFunction(()=>!document.querySelector('#app').classList.contains('chat-preparing')&&!document.querySelector('#app').classList.contains('chat-revealing'));
  const samples=await tp.evaluate(()=>{window.sampleFade=false;return window.fadeSamples.filter(sample=>!sample.preparing)});
  if(reducedMotion==='reduce'){
   // The sampled opacity can transiently lag one class flip (paint race), so
   // the reduce invariant is: the reveal never animates. Final visibility is
   // asserted separately below.
   assert.ok(samples.every(sample=>sample.animation==='none'),JSON.stringify({width,samples}));
  }else{
   // Headless shells can flip the reduced-motion emulation mid-test, which
   // makes the app legitimately skip the fade.
   const fadeSeen=await fadeWatch;
   if(!fadeSeen)assert.ok(await tp.evaluate(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches),JSON.stringify({width,samples,endReduce:await tp.evaluate(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches),revealed:await tp.evaluate(()=>({c1:document.querySelector('#app').classList.contains('chat-preparing'),c2:document.querySelector('#app').classList.contains('chat-revealing')}))}));
  }
  // The style recalc can lag one class flip right after the reveal; wait for
  // the settled visible state instead of a single read.
  await tp.waitForFunction(()=>{const list=document.querySelector('#messages');return Boolean(list)&&getComputedStyle(list).opacity==='1'},null,{timeout:8000});
  assert.deepEqual(transition.errors,[]);await transition.context.close();
 }
 console.log('Chat entrance: positioned before a single fade, cached visits, stable media updates, mobile and reduced motion passed');
 // Quoted photos reserve a compact thumbnail on desktop and mobile.
 for (const width of [1200,390]) {
  const quotePage=await browser.newPage({viewport:{width,height:850}});
  await quotePage.goto(base);
  await quotePage.waitForFunction(()=>customElements.get('wisp-message-list'));
  await quotePage.evaluate(async()=>{
   const list=document.createElement('wisp-message-list');list.id='photo-reply-check';list.className='messages';
   list.style.cssText='position:fixed;inset:60px 0 auto;width:100%;z-index:9999';
   list.chatId='quote-test';list.hasSelection=true;
   list.messages=[{id:'photo-answer',chat_id:'quote-test',type:'chat',body:'Beautiful photo!',timestamp:1790760000,reply:{message_id:'photo',type:'image',media_id:'demo-portrait',sender_name:'Bea',body:'Our holiday'}}];
   document.body.append(list);await list.updateComplete;
  });
  const thumb=quotePage.locator('#photo-reply-check .quote-thumbnail');
  await thumb.evaluate(img=>img.decode());
  const box=await thumb.boundingBox();assert.equal(box.width,52);assert.equal(box.height,52);
  const quoteBox=await quotePage.locator('#photo-reply-check .quoted-message').boundingBox();
  assert.ok(box.x+box.width<=quoteBox.x+quoteBox.width+1);
  assert.ok(quoteBox.x+quoteBox.width<=width);
  // Adding/removing a reaction keeps the image bubble and overlaid time stable.
  for (const fromMe of [0,1]) {
   await quotePage.evaluate(async fromMe=>{
    const list=document.querySelector('#photo-reply-check');
    list.messages=[{id:'react-photo',chat_id:'quote-test',type:'image',has_media:1,media_id:'demo-portrait',media_status:'ready',media_width:200,media_height:800,timestamp:1790760000,from_me:fromMe,reactions:[]}];
    await list.updateComplete;await list.querySelector('img').decode();
   },fromMe);
   const geometry=()=>quotePage.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const bubble=document.querySelector('[data-message-id="react-photo"]');
    const rect=el=>{const b=el.getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height,bottom:b.bottom,right:b.right}};
    return {bubble:rect(bubble),frame:rect(bubble.querySelector('.media-frame')),time:rect(bubble.querySelector('time')),position:getComputedStyle(bubble.querySelector('time')).position};
   });
   const before=await geometry();
   for (const reactions of [[{emoji:'👍',actor_id:'me',from_me:true}],[]]) {
    await quotePage.evaluate(async reactions=>{const list=document.querySelector('#photo-reply-check');list.messages=list.messages.map(m=>({...m,reactions}));await list.updateComplete},reactions);
    const after=await geometry();
    assert.equal(after.position,'absolute');
    assert.ok(Math.abs(after.bubble.height-before.bubble.height)<1,JSON.stringify({width,fromMe,before,after}));
    assert.ok(after.time.y>=after.frame.y&&after.time.bottom<=after.frame.bottom+1,JSON.stringify(after));
   }
  }
  await quotePage.close();
 }
 console.log('Image reply thumbnails: decoded image, fixed dimensions and no overflow on desktop/mobile passed');
 // Text must not widen a portrait/small image bubble. A narrow original stays
 // centered in the caption minimum; wide images shrink with the viewport.
 for(const width of [1200,390,320]){
  const p=await browser.newPage({viewport:{width,height:850},isMobile:width<700,hasTouch:width<700});await p.goto(base);
  await p.waitForFunction(()=>customElements.get('wisp-message-list'));
  await p.evaluate(async()=>{
   const list=document.createElement('wisp-message-list');list.id='caption-layout-check';list.className='messages';list.style.cssText='position:fixed;inset:0;width:100%;z-index:9999;overflow:auto';list.chatId='caption';list.hasSelection=true;list.isGroup=true;document.body.append(list);await list.updateComplete;
  });
  for(const fromMe of [0,1])for(const [w,h] of [[600,1200],[200,800],[64,64],[1600,900]]){
   await p.evaluate(async({fromMe,w,h})=>{
    const list=document.querySelector('#caption-layout-check');list.chatId=`caption-${fromMe}-${w}x${h}`;list.messages=[{id:'caption-image',chat_id:'caption',type:'image',has_media:1,media_id:`caption-${w}x${h}`,media_status:'ready',media_width:w,media_height:h,from_me:fromMe,sender_name:'Bea',timestamp:1790760000,body:'A caption with multiple words and a long link: https://example.com/'+('longpath'.repeat(35)),reactions:[]}];await list.updateComplete;
   },{fromMe,w,h});
   // A reused lazy image can still be switching requests after Lit's update.
   await p.waitForFunction(src=>{
    const image=document.querySelector('#caption-layout-check .inline-image');
    return image?.currentSrc===new URL(src,location.href).href&&image.complete&&image.naturalWidth>0;
   },`/api/media/caption-${w}x${h}`);
   await p.locator('#caption-layout-check .inline-image').evaluate(async image=>{
    await image.decode();await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
   });
   const bounds=await p.evaluate(()=>{
    const bubble=document.querySelector('#caption-layout-check .bubble'),frame=bubble.querySelector('.media-frame'),body=bubble.querySelector('.body');
    const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,width:r.width,right:r.right}};
    return {bubble:rect(bubble),frame:rect(frame),body:rect(body),scroll:body.scrollWidth,client:body.clientWidth,fit:getComputedStyle(frame.querySelector('img')).objectFit};
   });
   const target=Math.min(420,360*w/h,w);
   assert.ok(bounds.bubble.right<=width+1,JSON.stringify({width,w,h,bounds}));
   assert.ok(Math.abs(bounds.bubble.width-(Math.max(180,bounds.frame.width)+8))<2||bounds.bubble.width<188,JSON.stringify({width,w,h,bounds}));
   assert.ok(Math.abs((bounds.bubble.x+bounds.bubble.width/2)-(bounds.frame.x+bounds.frame.width/2))<1,JSON.stringify(bounds));
   assert.ok(bounds.scroll<=bounds.client+1,JSON.stringify(bounds));assert.equal(bounds.fit,'contain');
   if(width===1200)assert.ok(Math.abs(bounds.bubble.width-(Math.max(180,target)+8))<2,JSON.stringify(bounds));
   if(process.env.WISP_CAPTION_QA&&width===390&&fromMe===1&&w===600)await p.screenshot({path:process.env.WISP_CAPTION_QA});
  }
  // Learned dimensions update both frame and caption width together.
  await p.evaluate(async()=>{
   const list=document.querySelector('#caption-layout-check');list.messages=[{id:'unknown-caption',chat_id:'caption',type:'image',has_media:1,media_id:'caption-200x801',media_status:'ready',from_me:1,timestamp:1790760000,body:'Unknown size until decoding. '+('Words '.repeat(20))}];await list.updateComplete;await list.querySelector('img').decode();
  });
  await p.waitForFunction(()=>document.querySelector('#caption-layout-check .bubble').offsetWidth<200);
  await p.close();
 }
 console.log('Caption width: desktop/mobile, portrait/tiny/landscape, both sides, long URLs, centering and decoded-size updates passed');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
