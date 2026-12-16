import { MessageStore } from './core/message-store.ts';
import { ViewRequest } from './lib/view-request.ts';
import {loadUnreadOpening} from './services/chat-opening.js';
import {createReadTracker,unreadCount,closeReadNotifications,unreadTabTitle} from './services/unread.js';
import './components/wisp-chat-picker.js';
import './components/wisp-chat-controls.js';
import './components/wisp-chat-search.js';
import {collectRange,createSync} from './services/sync.ts';
import {sessionOutbox,bindOutbox,allowSending,stopSending} from './services/outbox.js';
import { sessionDrafts,bindDrafts } from './core/drafts.js';
import { chatMuted, muteLabel } from './core/chat-state.js';
import { createViewHistory } from './services/view-history.js';
import { attachKeyboardViewport } from './services/keyboard-viewport.js';
import './components/wisp-chat-list.js';
import './components/wisp-message-list.js';
import './components/wisp-composer.js';
import './components/wisp-connection.js';
import './components/wisp-settings.js';
import './components/wisp-gallery.js';
import { $, displayName } from './lib/utils.js';
import { apiJson } from './lib/api.ts';
import { connectLiveEvents } from './services/live-events.ts';
import { AppStore } from './core/app-store.ts';
import { ChatStore } from './core/chat-store.ts';
import { consumeLaunchTarget } from './services/launch-target.ts';
import { createNavigation } from './services/navigation.js';
import { createConversation } from './services/conversation.js';
import { createGallery } from './services/gallery.js';
import { createPwaService } from './services/pwa.js';
import { LitElement, html, render } from 'lit';
import { live } from 'lit/directives/live.js';
import { icon } from './lib/icons.js';
import { installSidebarResize } from './services/sidebar-resize.js';

/** Root Lit component and top-level Wisp application orchestration. */
export class WispApp extends LitElement {
  createRenderRoot() { return this; }

  render() { return html`<div id="app" class="app"></div>`; }

  connectedCallback() {
    super.connectedCallback();
    const root = this.querySelector('#app');
    if (root && !this._keyboardViewport) this._keyboardViewport = attachKeyboardViewport(root);
  }
  disconnectedCallback() {
    this._keyboardViewport?.(); this._keyboardViewport = null;
    super.disconnectedCallback();
  }
  async firstUpdated() {
    const root = this.querySelector('#app');
    // connectedCallback already attached the viewport; attaching again would
    // orphan its disposer.
    if (!this._keyboardViewport) this._keyboardViewport = attachKeyboardViewport(root);
    try {
      await startWisp(root);
    } catch (error) {
      console.error('Wisp startup failed', error);
    }
  }
}

customElements.define('wisp-app', WispApp);

async function startWisp(app) {


const appStore=new AppStore(window.matchMedia('(display-mode: standalone)').matches || navigator.standalone===true);
const chatStore=new ChatStore();
const messages=new MessageStore();
const viewHistory=createViewHistory({onChange:restoreView});
const {route}=viewHistory;
// Only transient presentation state lives here.
const state={
    chatPickerOpen: false,
    filter: '',
    settingsOpen: false,
    get messages(){return messages.get(route.selectedChatId)?.rows??[]},
    pendingReactions: new Set(),
    messageLoading: false,
    chatPreparing: false,
    chatLoadError: '',
    loadingOlder: false,
    olderLoadError: false,
    newWhileReading: 0,
    searchResults: null,
    scrollMode: 'idle',
    keyboardSelection: null,
    keyboardNavActive: false,
    activePane: 'right',
  };
let toastTimer=null,settingsReturnFocus=null,settingsKeyHandler=null;
let imageScrollIntent=null;
function showToast(message,kind='error'){let el=$('#appToast');if(!el){el=document.createElement('div');el.id='appToast';app.appendChild(el)}el.className=`app-toast ${kind}`;el.textContent=message;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{el.hidden=true},4500)}
let navigation,conversation,gallery,pwa;
let appUpdateAvailable=false,appUpdateApplying=false;
let account=null,leaving=false,syncPending=false,liveVersion=0;
let hadConnection=false,liveInterrupted=false;
const canReadHistory=()=>hadConnection&&!['disconnecting','waiting_for_qr','authenticating'].includes(appStore.connection.state);
const readTracker=createReadTracker({getState:()=>({
 selectedChatId:route.selectedChatId,chatStates:chatStore.chatStates,readMode:appStore.readMode,
 messages:state.messages,chats:chatStore.chats,knownChats:chatStore.knownChats
}),apiJson:(url,options)=>apiJson(url,{...options,headers:{...options.headers,'X-Wisp-Account':account}}),onState:applyChatState,onRead:closeReadNotifications,
 canRead:()=>account&&!leaving&&!syncPending&&!liveInterrupted&&!messages.get(route.selectedChatId)?.uncertain&&appStore.connection.state==='connected'&&document.visibilityState==='visible'&&Boolean(route.selectedChatId)&&route.view==='chat'&&!state.chatPreparing&&!state.messageLoading&&!state.chatLoadError&&!route.imageViewer&&!state.settingsOpen&&!state.chatPickerOpen&&viewHistory?.current().overlay!=='search'&&app.classList.contains('open')&&!app.classList.contains('initial-setup-mode'),
 isRendered:id=>[...app.querySelectorAll('#messages [data-message-id]')].some(el=>el.dataset.messageId===id)
});
const markVisibleChatRead=()=>void readTracker.markVisible();

let imageReturnFocus=null;
let suspendedAnchor=null;
const chatPositions=new Map();
function rememberPosition(){
  if(!state.chatPreparing&&route.selectedChatId&&route.view==='chat')chatPositions.set(route.selectedChatId,{anchor:conversation?.captureScrollAnchor(),bottom:conversation?.isNearBottom()});
}
function backToSelection(fromHistory=false){
  if(!fromHistory&&viewHistory?.current().searchMessage){history.back();return}
  if(!fromHistory&&route.imageViewer){closeImageViewer();return}
  if(!fromHistory&&viewHistory?.toOverview())return;
  dismissImageViewer();imageScrollIntent=null;
  const previous=route.selectedChatId;
  rememberPosition();messages.leave(previous);chatRequests.cancel();chatLoadToken=undefined;cancelChatPreparation();gallery.cancel();
  $('#messages')?.closePanel(false);$('#composer')?.closePicker();
  if(state.settingsOpen)closeSettings();
  navigation.clearSearch();conversation.resetForChat();
  route.selectedChatId=null;route.view='chat';state.activePane='left';
  state.keyboardNavActive=window.matchMedia('(min-width: 701px)').matches;
  state.keyboardSelection=previous?`chat:${previous}`:null;
  app.classList.remove('open');renderShell();
  requestAnimationFrame(()=>{if(route.selectedChatId||app.classList.contains('open'))return;const chat=[...app.querySelectorAll('#chatList .chat')].find(el=>el.dataset.id===previous);(chat||$('#settingsBtn'))?.focus({preventScroll:true})});
}

function returnFromGallery(){
  gallery.cancel();route.view='chat';renderShell();
  const chatId=route.selectedChatId,saved=chatPositions.get(chatId);
  void $('#messages')?.updateComplete.then(()=>{
    if(route.view!=='chat'||route.imageViewer||route.selectedChatId!==chatId||state.chatPreparing)return;
    if(saved?.bottom)conversation.scrollBottom({initial:true});else if(saved?.anchor)conversation.restoreScrollAnchor(saved.anchor);
    $('#mediaBtn')?.focus({preventScroll:true});markVisibleChatRead();
  });
}

function connectionLabel(){if(appStore.connection.state==='connected'&&appStore.connection.syncing)return appStore.connection.syncPhase==='importing_history'?'Syncing chats…':appStore.connection.syncPhase==='settling_history'?'Finishing sync…':appStore.connection.syncPhase==='checking_history'?'Checking history…':'Syncing…';return({starting:'Starting…',disconnecting:'Disconnecting…',reconnecting:'Reconnecting…',waiting_for_qr:'Waiting for QR scan',authenticating:'Signing in…',connected:'Connected',disconnected:'Disconnected',error:'Connection error'}[appStore.connection.state]||appStore.connection.state)}
function resetAccount(){
 if(leaving)return;
 leaving=true;stopSending();chatRequests.cancel();gallery.cancel();stopLive?.();
 app.replaceChildren();app.hidden=true;
 history.replaceState(null,'',window.location.pathname);
 window.location.reload();
}
function verifyAccount(status){
 const next=status.state==='connected'?status.account:null;
 if(account&&((next&&next!==account)||['disconnecting','waiting_for_qr','authenticating'].includes(status.state)||status.errorCode==='logged_out')){
  resetAccount();return false;
 }
 if(!next||!/^([a-f0-9]{64})$/.test(next)){stopSending();return false}
 if(!account){
  account=next;viewHistory.bindAccount(next);bindDrafts(account);bindOutbox(account);observeOutbox();
 }
 if(!leaving&&!liveInterrupted)allowSending();
 return !leaving;
}

function applyConfig(config){
 const previous=appStore.readMode;
 appStore.applyConfig(config);
 if(previous!==appStore.readMode)readTracker.reset();
}
async function saveConfig(patch){
  const config=await apiJson('/api/config',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(patch)});
  applyConfig(config);
  syncSettings();
}
async function loadChats({render=true}={}){
  const version=liveVersion;
  const rows=await apiJson('/api/chats');
  if(leaving||version!==liveVersion)return;
  chatStore.replace(rows);
  scheduleMuteRefresh();
  if(render)renderChatList();
  renderConversationHeader();
}
let muteRefreshTimer;
function scheduleMuteRefresh(){
 clearTimeout(muteRefreshTimer);
 const values=[...chatStore.chatStates.values(),...chatStore.chats].map(p=>p.mute_until*1000-Date.now()).filter(ms=>ms>0);
 if(values.length)muteRefreshTimer=setTimeout(()=>{renderChatList();renderConversationHeader();$('#chatControls')?.requestUpdate();$('#chatPicker')?.requestUpdate();scheduleMuteRefresh()},Math.min(...values,2147483647)+20);
}
function applyChatState(p){
 if(!chatStore.applyState(p))return;
 const cleared=sessionDrafts.invalidate(p.chat_id,p.draft_revision);sessionOutbox.invalidate(p.chat_id,p.draft_revision);
 if(cleared)chatStore.localUnread(p.chat_id);
 if(p.closed&&state.searchResults){state.searchResults={chats:state.searchResults.chats.filter(c=>c.id!==p.chat_id),messages:state.searchResults.messages.filter(m=>m.chat_id!==p.chat_id)}}
 $('#chatPicker')?.requestUpdate();
 const controls=$('#chatControls');if(controls?.context.id===p.chat_id)controls.context={...controls.context,state:p};
 scheduleMuteRefresh();renderChatList();renderConversationHeader();
}
function showChatControls(mode){
 if(mode==='new'){showChatPicker();return}
 if(state.chatPickerOpen){hideChatPicker();viewHistory.replaceOverlay(mode)}
 if(appStore.connection.state!=='connected')return;
 const id=route.selectedChatId,c=chatStore.chats.find(c=>c.id===id)||chatStore.knownChats.get(id);
 $('#messages')?.closePanel(false);$('#composer')?.closePicker();
 viewHistory.openOverlay(mode);
 void $('#chatControls').show(mode,{id,name:c?displayName(c.name,id,c.type):id,state:chatStore.chatStates.get(id)||c||{}});
}
let pickerReturnFocus=null,pickerPreviousPane='left';
function showChatPicker(){
 if(appStore.connection.state!=='connected'||state.chatPickerOpen)return;
 pickerReturnFocus=$('#newChatBtn');pickerPreviousPane=state.activePane;
 document.activeElement?.blur();$('#messages')?.closePanel(false);$('#composer')?.closePicker();
 viewHistory.openOverlay('new');state.chatPickerOpen=true;state.keyboardNavActive=false;state.activePane='left';
 renderShell({refreshMessages:false});void $('#chatPicker').open();
}
function hideChatPicker(){
 if(!state.chatPickerOpen)return;
 state.chatPickerOpen=false;$('#chatPicker')?.hide();state.activePane=pickerPreviousPane;
 renderShell({refreshMessages:false});
 if(pickerReturnFocus?.isConnected)pickerReturnFocus.focus({preventScroll:true});
}
async function closeChatControls(){
 hideChatPicker();
 $('#chatControls')?.hide();
 if(viewHistory.current().overlay){await new Promise(resolve=>{window.addEventListener('popstate',resolve,{once:true});viewHistory.closeOverlay()})}
}
async function openChatSearch(){
  const chat=route.selectedChatId;
  await closeChatControls();
  if(!chat||chat!==route.selectedChatId||route.view!=='chat')return;
  viewHistory.openOverlay('search');
  await $('#chatSearch').open(chat,{reset:true});
}
function closeChatSearch(){
  $('#chatSearch')?.hide();
  viewHistory.closeOverlay();
  $('#chatMenuBtn')?.focus();
  markVisibleChatRead();
}
function openChatSearchHit(messageId){
  const chat=route.selectedChatId;
  if(!chat||viewHistory.current().overlay!=='search')return;
  $('#chatSearch').hide();
  viewHistory.openSearchHit(chat,messageId);
  void openMessage(chat,messageId,null,{preserveHistory:true});
}
async function completeChatAction({action,state:next,option,pickerActive}){
 applyChatState(next);
 if(option)chatStore.remember(option);
 if(pickerActive===false){await loadChats();return}
 await closeChatControls();
 if(action==='close'){dismissImageViewer();if(route.selectedChatId===next.chat_id)backToSelection();await loadChats();return}
 await loadChats();
 if(action==='open'){navigation.clearSearch();await selectChat(next.chat_id)}
}
const chatRequests = new ViewRequest();
let chatLoadToken;
const nextLayoutFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
let chatPreparation=null;
function cancelChatPreparation(){clearTimeout(chatPreparation?.timer);chatPreparation=null;state.chatPreparing=false;state.chatLoadError='';app.classList.remove('chat-preparing','chat-revealing')}
function beginChatPreparation(token){
  clearTimeout(chatPreparation?.timer);app.classList.remove('chat-revealing');
  $('#messages')?.closePanel(false);$('#composer')?.closePicker();
  state.chatPreparing=true;state.chatLoadError='';state.activePane='right';state.keyboardNavActive=false;
  chatPreparation={token,show:false,timer:setTimeout(()=>{
    if(!isCurrentChat(token))return;
    chatPreparation.show=true;
    renderShell({refreshMessages:false});
  },150)};
}
const isCurrentChat=token=>token===chatLoadToken&&chatPreparation?.token===token;
async function revealPreparedChat(token,position,cached=false){
  if(cached)clearTimeout(chatPreparation?.timer);
  await conversation.renderMessages({loading:false});
  await $('#composer')?.updateComplete;
  if(!isCurrentChat(token))return false;
  await nextLayoutFrame();
  if(!isCurrentChat(token))return false;
  conversation.positionMessages(position);
  clearTimeout(chatPreparation.timer);
  state.chatPreparing=false;chatPreparation=null;
  renderShell({refreshMessages:false});conversation.updateNewButton();
  app.classList.toggle('chat-revealing',!cached&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  markVisibleChatRead();
  return true;
}
async function failChatPreparation(token,error){
  if(!isCurrentChat(token))return;
  clearTimeout(chatPreparation.timer);chatPreparation.show=true;
  state.messageLoading=false;state.chatLoadError=error.message||'Could not load messages.';
  renderShell({refreshMessages:false});
}
async function selectChat(id,{restore=false}={}){if(route.imageViewer)dismissImageViewer();viewHistory?.openChat(id,{preserveImage:restore});imageScrollIntent=null;
  if(id===route.selectedChatId&&route.view==='chat'){
    if(state.chatPreparing&&!state.chatLoadError)return;
    if(!state.chatPreparing&&!unreadCount(chatStore.chatStates.get(id))){app.classList.add('open');markVisibleChatRead();renderChatList();renderConversationHeader();focusComposer();return}
  }
  rememberPosition();
  messages.leave(route.selectedChatId);
  gallery.cancel();
  const token=chatRequests.start();
  chatLoadToken=token;
  route.selectedChatId=id;chatStore.localUnread(id);route.view='chat';state.keyboardNavActive=false;
  conversation.resetForChat();app.classList.add('open');beginChatPreparation(token);
  const pref=chatStore.chatStates.get(id);
  const unreadTarget=unreadCount(pref)>0?(pref.first_unread_id||pref.last_incoming_id):null;
  const timeline=messages.open(id,Boolean(unreadTarget));
  const saved=chatPositions.get(id);
  const anchorId=!unreadTarget&&!saved?.bottom?saved?.anchor?.id:null;
  const restoreId=anchorId&&!timeline.byId.has(anchorId)?anchorId:null;
  const hasCached=timeline.latest&&!restoreId;
  const baseline=[...timeline.byId.keys()];
  timeline.uncertain=true;
  let openingTarget=unreadTarget;
  state.messageLoading=!hasCached;
  renderShell({refreshMessages:false});
  // Fetch concurrently with cached preparation. Convert rejection immediately so
  // even a fast failure cannot become an unhandled promise during layout.
  const response=(unreadTarget||restoreId
    ?loadUnreadOpening({chatId:id,targetId:unreadTarget||restoreId,apiJson:url=>apiJson(url,{signal:token}),isCurrent:()=>token===chatLoadToken&&route.selectedChatId===id})
      .then(result=>{openingTarget=unreadTarget?result?.targetId:null;return result?.messages||[]})
    :collectRange(id,timeline.boundary,timeline.rows[0]?.id,url=>apiJson(url,{signal:token}))
      .then(result=>{if(result.rebuild&&token===chatLoadToken)rebuild(timeline,result.rows,baseline);return result.rows}))
    .then(data=>({data}),error=>({error}));
  if(hasCached){
    if(!await revealPreparedChat(token,{anchor:saved?.anchor,bottom:!saved||saved.bottom},true))return;
    if(token!==chatLoadToken)return;if(state.activePane==='right'&&!state.keyboardNavActive)focusComposer();
  }
  const result=await response;
  if(token!==chatLoadToken||route.selectedChatId!==id)return;
  if(result.error){
    if(hasCached)showToast('Could not refresh messages. Showing stored messages.','info');
    else await failChatPreparation(token,result.error);
    return;
  }
  const data=result.data??[];
  const atBottom=conversation.isNearBottom(),anchor=conversation.captureScrollAnchor();
  if(!hasCached)timeline.hasOlder=data.length>0;
  timeline.latest=true;timeline.boundary=data.at(-1)?.id;timeline.uncertain=false;
  messages.merge(id,data);
  state.messageLoading=false;
  const restoredAnchor=saved?.anchor&&timeline.byId.has(saved.anchor.id)?saved.anchor:null;
  if(hasCached){
    await conversation.renderMessages({loading:false});
    if(token!==chatLoadToken||route.selectedChatId!==id)return;
    if(atBottom)conversation.scrollBottom();else conversation.positionMessages({anchor});markVisibleChatRead();
  }else if(await revealPreparedChat(token,openingTarget?{messageId:openingTarget}:unreadTarget?{bottom:true}:{anchor:restoredAnchor,bottom:!restoredAnchor||saved.bottom})){
    if(openingTarget&&token===chatLoadToken)await conversation.highlightMessage(openingTarget);
    if(state.activePane==='right'&&!state.keyboardNavActive)focusComposer();
  }
}

async function openMessage(chatId,messageId,loaded=null,{preserveHistory=false}={}){
  if(route.imageViewer)dismissImageViewer();
  if(!preserveHistory)viewHistory?.openChat(chatId);
  imageScrollIntent=null;
  rememberPosition();
  messages.leave(route.selectedChatId);
  gallery.cancel();
  const token=chatRequests.start();
  chatLoadToken=token;
  const timeline=messages.open(chatId,true);
  route.selectedChatId=chatId;route.view='chat';chatStore.localUnread(chatId);conversation.resetForChat();app.classList.add('open');beginChatPreparation(token);
  state.messageLoading=true;renderShell({refreshMessages:false});
  try{
    const data=loaded||await apiJson(`/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/context`,{signal:token});
    if(token!==chatLoadToken||route.selectedChatId!==chatId)return;
    if(!data?.some(message=>message.id===messageId))throw new Error('Message not found.');
    messages.merge(chatId,data);timeline.hasOlder=true;state.messageLoading=false;
    if(await revealPreparedChat(token,{messageId})){
      await conversation.highlightMessage(messageId);if(state.activePane==='right'&&!state.keyboardNavActive)focusComposer();
    }
  }catch(error){if(token===chatLoadToken)await failChatPreparation(token,error)}
}
async function openQuote(quote){
  const signal=chatLoadToken,origin=route.selectedChatId,chat=quote.chat_id||origin;
  if(chat===origin&&state.messages.some(m=>m.id===quote.message_id)){await conversation.highlightMessage(quote.message_id);return}
  try{
    const rows=await apiJson(`/api/chats/${encodeURIComponent(chat)}/messages/${encodeURIComponent(quote.message_id)}/context`,{signal});
    if(!signal?.aborted&&route.selectedChatId===origin)await openMessage(chat,quote.message_id,rows);
  }catch(error){if(signal?.aborted)return;showToast(error.status===404?'Original message is not available.':'Could not open the original message.','info')}
}
function selectReply(message){if(appStore.sendEnabled&&!appStore.mirrorOnly&&message.chat_id===route.selectedChatId)$('#composer')?.setReply(message)}
// Chat-state bursts (sync phase) arrive per chat; one list fetch per burst
// window is enough.
let chatListRefreshTimer=null;
function scheduleChatListRefresh(){
  if(chatListRefreshTimer)return;
  chatListRefreshTimer=setTimeout(()=>{chatListRefreshTimer=null;void loadChats().catch(()=>showToast('Could not refresh chat list.'))},500);
}
async function updateReactionView(data){
  if(!messages.change(data.chat_id,data.message_id,{reaction:data}))return;
  if(route.selectedChatId!==data.chat_id||!messages.get(data.chat_id)?.byId.has(data.message_id))return;
  const anchor=conversation.captureScrollAnchor(),bottom=conversation.isNearBottom();
  if(route.view==='chat'){await conversation.renderMessages();if(route.selectedChatId!==data.chat_id)return;if(bottom)conversation.scrollBottom();else conversation.restoreScrollAnchor(anchor)}
}
async function setReaction({message,emoji}){
  if(!account||leaving||liveInterrupted||!appStore.sendEnabled||appStore.mirrorOnly||state.pendingReactions.has(message.id))return;
  state.pendingReactions=new Set(state.pendingReactions).add(message.id);await conversation.renderMessages();
  try{
    const data=await apiJson(`/api/chats/${encodeURIComponent(message.chat_id)}/messages/${encodeURIComponent(message.id)}/reactions`,{method:'POST',headers:{'content-type':'application/json','X-Wisp-Account':account},body:JSON.stringify({emoji})});
    if(data?.ok!==true)throw new Error('Reaction could not be sent.');
    await updateReactionView(data);
  }catch(error){showToast(error.message||'Reaction could not be sent.')}
  finally{state.pendingReactions=new Set(state.pendingReactions);state.pendingReactions.delete(message.id);if(route.selectedChatId===message.chat_id&&route.view==='chat')await conversation.renderMessages()}
}
function applyEdit(data){
  if(!messages.change(data.chat_id,data.message_id,{edit:data}))return false;
  chatStore.editPreview(data.chat_id,data.message_id,data.body);
  return true;
}
async function updateEditView(data){
  if(!applyEdit(data)||route.view!=='chat')return;
  const token=chatLoadToken;
  const anchor=conversation.captureScrollAnchor(),atBottom=conversation.isNearBottom();
  await conversation.renderMessages();
  if(token!==chatLoadToken)return;
  if(atBottom)conversation.scrollBottom();else conversation.restoreScrollAnchor(anchor);
}
async function updateDeletionView(data){
  const token=chatLoadToken;
  const anchor=conversation.captureScrollAnchor();
  messages.change(data.chat_id,data.message_id,{deleted:true});
  if(route.selectedChatId===data.chat_id&&!messages.get(data.chat_id)?.byId.has(data.message_id)){
    try{
      const rows=await apiJson(`/api/chats/${encodeURIComponent(data.chat_id)}/messages/${encodeURIComponent(data.message_id)}/context`,{signal:token});
      const target=rows?.find(m=>m.id===data.message_id);
      if(target&&token===chatLoadToken)messages.merge(data.chat_id,[target]);
    }catch{} // Local target may have been explicitly purged.
  }
  if(token!==chatLoadToken||route.view!=='chat')return;
  await conversation.renderMessages();
  if(token===chatLoadToken)conversation.restoreScrollAnchor(anchor);
}
async function syncReactions(){
  const signal=chatLoadToken,chat=route.selectedChatId;if(!chat||!state.messages.length)return;
  const deletions=await apiJson(`/api/chats/${encodeURIComponent(chat)}/deletions`,{signal,retry:false});
  if(signal?.aborted||route.selectedChatId!==chat)return;
  for(const data of deletions??[])messages.change(data.chat_id,data.message_id,{deleted:true});
  const ids=state.messages.map(m=>m.id);
  // Long conversations may contain several loaded pages.
  for(let i=0;i<ids.length;i+=200){
    const q=new URLSearchParams();ids.slice(i,i+200).forEach(id=>q.append('message_id',id));
    const states=await apiJson(`/api/chats/${encodeURIComponent(chat)}/reactions?${q}`,{signal,retry:false});
    if(signal?.aborted||route.selectedChatId!==chat)return;
    for(const data of states??[])messages.change(data.chat_id,data.message_id,{reaction:data});
  }
  const editIDs=[...new Set(state.messages.flatMap(m=>[m.id,...(m.reply?.message_id&&(!m.reply.chat_id||m.reply.chat_id===chat)?[m.reply.message_id]:[])]))];
  for(let i=0;i<editIDs.length;i+=200){
    const q=new URLSearchParams();editIDs.slice(i,i+200).forEach(id=>q.append('message_id',id));
    const changes=await apiJson(`/api/chats/${encodeURIComponent(chat)}/edits?${q}`,{signal,retry:false});
    if(signal?.aborted||route.selectedChatId!==chat)return;
    for(const data of changes??[])applyEdit(data);
  }
  renderChatList();
  const anchor=conversation.captureScrollAnchor();
  if(route.view==='chat'){await conversation.renderMessages();if(!signal?.aborted)conversation.restoreScrollAnchor(anchor)}
}
function rebuild(timeline,rows,baseline){
 // Retain live arrivals newer than the REST snapshot during a reset.
 const keep=new Set(rows.map(row=>row.id));
 for(const id of baseline)if(!keep.has(id))timeline.byId.delete(id);
 timeline.hasOlder=true;timeline.changed();
}
async function refreshSelectedMessages(){
 const id=route.selectedChatId,token=chatLoadToken,timeline=messages.get(id);
 if(!id||!timeline?.latest||state.chatPreparing)return;
 timeline.uncertain=true;
 const baseline=[...timeline.byId.keys()];
 const {rows,rebuild:reset}=await collectRange(id,timeline.boundary,timeline.rows[0]?.id,url=>apiJson(url,{signal:token,retry:false}));
 if(route.selectedChatId!==id||token!==chatLoadToken||leaving)return;
 const anchor=conversation.captureScrollAnchor(),bottom=conversation.isNearBottom();
 if(reset)rebuild(timeline,rows,baseline);
 messages.merge(id,rows);
 timeline.boundary=rows.at(-1)?.id;
 timeline.uncertain=false;
 if(route.view!=='chat')return;
 await conversation.renderMessages();if(route.selectedChatId!==id||token!==chatLoadToken)return;
 if(bottom||reset)conversation.scrollBottom();else conversation.restoreScrollAnchor(anchor);
 markVisibleChatRead();
}
function renderShell({refreshMessages=true}={}){
  const connected=appStore.connection.state==='connected',initialSetup=connected&&appStore.connection.initialBootstrap===true;
  if(connected)hadConnection=true;
  const paused=(!connected&&!canReadHistory())||initialSetup;
  const connectionHint=!connected&&!paused?'WhatsApp disconnected':liveInterrupted&&connected?'Live updates interrupted':'';
  const oldMessages=$('#messages');
  if(paused&&oldMessages&&!oldMessages.hidden&&!suspendedAnchor){suspendedAnchor=conversation?.captureScrollAnchor();conversation?.clearInitialTimer()}
  app.classList.toggle('chat-preparing',state.chatPreparing);
  app.classList.toggle('picker-open',state.chatPickerOpen&&!paused);
  app.classList.toggle('connection-mode',paused&&!initialSetup);
  app.classList.toggle('initial-setup-mode',initialSetup);
  render(html`
    <div class="initial-setup" ?hidden=${!initialSetup} role="status" aria-live="polite"><div class="initial-setup-card"><span class="connection-spinner" aria-hidden="true"></span><h2>${appStore.connection.syncPhase==='checking_history'?'Finishing setup…':appStore.connection.syncPhase==='settling_history'?'Preparing chats…':'Importing messages…'}</h2><p>Preparing your chats, messages and contact information.</p></div></div>
    <aside class="sidebar" ?hidden=${initialSetup}>
      <div class="sidebar-top top" ?hidden=${state.chatPickerOpen&&!paused}><h1><a class="wisp-brand" href="https://github.com/desirevolution/wisp" target="_blank" rel="noopener noreferrer" aria-label="Wisp project on GitHub (opens in a new tab)" title="Wisp on GitHub"><img src="/icons/icon.svg" alt="" width="32" height="32"><span>Wisp</span></a></h1><button class="icon-btn" id="newChatBtn" aria-label="New chat" title="New chat" ?hidden=${paused} @pointerdown=${e=>{if(document.activeElement?.matches('textarea'))e.preventDefault()}} @click=${()=>showChatControls('new')}>${icon('newChat')}</button><button class="icon-btn" id="settingsBtn" aria-label="Open settings" title="Settings">${icon('settings')}</button></div>
      <div id="searchWrap" class="search" data-key="search" ?hidden=${paused||state.chatPickerOpen}><input id="search" type="search" aria-label="Search chats and messages" placeholder="Search chats and messages" .value=${live(state.filter)} autocomplete="off" autocorrect="off" spellcheck="false"></div>
      <wisp-chat-list id="chatList" .source=${chatStore} class="chat-list" ?hidden=${paused||state.chatPickerOpen}></wisp-chat-list>
      <wisp-chat-picker id="chatPicker" class="chat-picker" .blocked=${paused} .chatStates=${chatStore.chatStates} ?hidden=${paused||!state.chatPickerOpen} @chat-picker-close=${()=>void closeChatControls()} @chat-action-complete=${e=>void completeChatAction(e.detail).catch(()=>showToast('Chat was opened, but the view could not refresh. Try again.'))}></wisp-chat-picker>
      <div class="connection-summary" ?hidden=${!connectionHint&&connected}><i class="dot"></i><span role="status">${connectionHint||connectionLabel()}</span></div>
      <div id="keyboardHint" class="keyboard-hint" aria-hidden="true" hidden>↑↓ Navigate · Enter Open</div>
    </aside>
    <div id="sidebarResize" class="sidebar-resize" role="separator" tabindex="0" aria-label="Chat list width" aria-orientation="vertical" title="Resize chat list (arrow keys)" ?hidden=${paused}></div>
    <main class=${route.imageViewer?'conversation image-open':'conversation'} ?hidden=${initialSetup}>
      <div class="conversation-top top"><button class="back" id="back" aria-label=${route.imageViewer||route.view==='gallery'?'Back to chat':viewHistory?.current().searchMessage?'Back to search results':'Back to chats'} title=${route.imageViewer||route.view==='gallery'?'Back to chat':viewHistory?.current().searchMessage?'Back to search results':'Back to chats'} ?hidden=${paused||!route.selectedChatId}>${icon('back')}</button><div class="conversation-heading"><div class="conversation-title"><h2 id="conversationTitle">Messages</h2>${connectionHint?html`<small role="status">${connectionHint}</small>`:null}</div><span id="headerMuted" class="chat-muted" hidden>${icon('mute')}</span></div><button class="icon-btn media-btn" id="mediaBtn" aria-label="Media, links and documents" title="Media, links and documents" ?disabled=${state.chatPreparing} ?hidden=${paused||!route.selectedChatId}>${icon('grid')}</button><button id="chatMenuBtn" class="icon-btn" ?disabled=${!connected} aria-haspopup="dialog" aria-expanded="false" aria-label="Chat menu" title="Chat menu" ?hidden=${paused||!route.selectedChatId} @pointerdown=${e=>{if(document.activeElement?.matches('textarea'))e.preventDefault()}} @click=${()=>$('#chatControls')?.mode?void closeChatControls():showChatControls('menu')}>${icon('more')}</button></div>
      <wisp-message-list id="messages" class="messages" .inert=${state.chatPreparing||Boolean(route.imageViewer)} aria-busy=${state.chatPreparing?'true':'false'} ?hidden=${paused||route.view!=='chat'}></wisp-message-list>
      <div id="chatLoading" class="chat-loading" role="status" aria-live="polite" ?hidden=${!chatPreparation?.show||paused||route.view!=='chat'}>${state.chatLoadError?html`<div><b>Could not load messages</b><p>${state.chatLoadError}</p><button @click=${()=>{const hit=viewHistory.current().searchMessage;return hit?openMessage(route.selectedChatId,hit,null,{preserveHistory:true}):selectChat(route.selectedChatId)}}>Try again</button></div>`:html`<span>Loading messages…</span>`}</div>
      <wisp-gallery id="gallery" class="messages" ?hidden=${paused||route.view!=='gallery'}></wisp-gallery>
      <button id="newMessages" class="new-messages" hidden></button>
      <wisp-composer id="composer" .inert=${state.chatPreparing||Boolean(route.imageViewer)} ?hidden=${paused||!appStore.sendEnabled||appStore.mirrorOnly||!connected||!route.selectedChatId||route.view!=='chat'}></wisp-composer>
      <section id="imageViewer" class="image-viewer" role="region" aria-label="Image viewer" ?hidden=${paused||!route.imageViewer}>
        ${route.imageViewer?html`<div class="image-viewer-stage"><img src=${route.imageViewer.src} alt=${route.imageViewer.alt||'Image'}></div><p>${route.imageViewer.alt||''}</p>`:null}
      </section>
      <wisp-connection id="connectionView" .source=${appStore} ?hidden=${!paused||connected}></wisp-connection>
    </main>
    <div class="update-notice app-update-notice" ?hidden=${!appUpdateAvailable}><span role="status">Wisp app update ready.</span>
      <button id="applyAppUpdate" type="button" ?disabled=${appUpdateApplying}>${appUpdateApplying?'Updating…':'Update now'}</button>
      <button id="dismissAppUpdate" type="button" ?disabled=${appUpdateApplying}>Later</button>
    </div>
    <div id="updateNotice" class="update-notice" role="status" ?hidden=${appUpdateAvailable||!appStore.update?.available}>Update ${appStore.update?.latest} available <a href=${appStore.update?.url||'https://github.com/desirevolution/wisp/releases'} target="_blank" rel="noopener noreferrer">View release</a></div>
    <wisp-chat-controls id="chatControls" @chat-controls-close=${()=>void closeChatControls()} @chat-search-open=${openChatSearch} @chat-action-complete=${e=>void completeChatAction(e.detail).catch(()=>showToast('Chat settings were saved, but the view could not refresh. Try again.'))}></wisp-chat-controls>
    <wisp-chat-search id="chatSearch"
      @chat-search-close=${closeChatSearch} @chat-search-result=${event=>openChatSearchHit(event.detail)}>
    </wisp-chat-search>
    <wisp-settings id="settings" ?hidden=${!state.settingsOpen}></wisp-settings>
    <div id="appToast" role="status" aria-live="polite" hidden></div>
  `,app);
  wireShell();navigation?.updateActivePane();
  syncSettings();if(paused&&$('#newMessages'))$('#newMessages').hidden=true;
  if(connected&&!initialSetup){
    renderChatList();renderConversationHeader();
    if(refreshMessages&&route.view==='chat')void conversation.renderMessages().then(()=>{if(suspendedAnchor){state.scrollMode='idle';conversation.restoreScrollAnchor(suspendedAnchor);suspendedAnchor=null}});

  }
}
function renderChatList(){document.title=unreadTabTitle(chatStore);navigation?.renderChatList()}
function renderConversationHeader(){const title=$('#conversationTitle'),btn=$('#mediaBtn');if(!title)return;const c=chatStore.chats.find(c=>c.id===route.selectedChatId)||chatStore.knownChats.get(route.selectedChatId);const pref=chatStore.chatStates.get(route.selectedChatId)||c;const badge=$('#headerMuted');if(badge){badge.hidden=!chatMuted(pref);badge.title=muteLabel(pref);badge.setAttribute('aria-label',muteLabel(pref))}title.textContent=(c?displayName(c.name,c.id,c.type):'Messages')+(route.imageViewer?' · Image':'');if(btn)btn.hidden=!route.selectedChatId||Boolean(route.imageViewer)}
async function retryMedia(messageId){
  const el=$('#messages');
  const button=[...el?.querySelectorAll('.retry-media')||[]].find(b=>b.closest('[data-message-id]')?.dataset.messageId===messageId);
  if(button){button.disabled=true;button.textContent='Retrying…'}
  try{
    await apiJson(`/api/media/message/${encodeURIComponent(messageId)}/retry`,{method:'POST',timeoutMs:25000});
    // The backend retry is asynchronous. Refresh immediately to show pending,
    // then once more after the backend's retry timeout so pending cannot look
    // permanent even if no SSE event arrives.
    await refreshSelectedMessages();
    const retryChatId=route.selectedChatId,retryToken=chatLoadToken;
    setTimeout(()=>{if(route.selectedChatId===retryChatId&&chatLoadToken===retryToken)refreshSelectedMessages().catch(()=>{})},21000);
  }catch(err){
    showToast(err?.kind==='timeout'?'Media retry timed out':(err?.message||'Media retry failed'));
    await refreshSelectedMessages().catch(()=>{});
  }finally{
    if(button?.isConnected){button.disabled=false;button.textContent='Retry'}
  }
}
function renderUpdateNotice(){renderShell({refreshMessages:false})}
async function followSentImage({chatId,messageId}){
  if(route.selectedChatId!==chatId||route.view!=='chat'||state.chatPreparing)return;
  const intent={chatId,messageId};imageScrollIntent=intent;
  await $('#composer')?.updateComplete;
  if(imageScrollIntent!==intent||route.selectedChatId!==chatId)return;
  conversation.scrollBottom({initial:true,force:true});
  // Acknowledgement can arrive before SSE (or after an SSE interruption).
  // Merge the local message context without replacing already loaded history.
  if(messageId&&!state.messages.some(m=>m.id===messageId)){
    try{
      const rows=await apiJson(`/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/context`);
      if(imageScrollIntent!==intent||route.selectedChatId!==chatId||route.view!=='chat')return;
      messages.merge(chatId,rows??[]);
      await conversation.renderMessages();
      if(route.selectedChatId===chatId)conversation.scrollBottom({initial:true,force:true});
    }catch{/* The live event may still arrive; an acknowledged send is never retried. */}
  }
  if(state.messages.some(m=>m.id===messageId)&&imageScrollIntent===intent)imageScrollIntent=null;
}
function dismissImageViewer(){
  const wasOpen=Boolean(route.imageViewer);route.imageViewer=null;
  if(wasOpen){renderShell({refreshMessages:false});markVisibleChatRead()}
  if(imageReturnFocus?.isConnected)imageReturnFocus.focus({preventScroll:true});
  imageReturnFocus=null;
}
function closeImageViewer(){if(!viewHistory?.closeImage())dismissImageViewer()}
function openImageViewer(image,{history=true}={}){
  if(!route.selectedChatId)return;
  if(!route.imageViewer)imageReturnFocus=document.activeElement;
  $('#messages')?.closePanel(false);
  if(history)viewHistory.openImage(image,route.selectedChatId);
  route.imageViewer=image;renderShell({refreshMessages:false});
  $('#back')?.focus({preventScroll:true});
}
function focusComposer(){if(state.chatPreparing||!appStore.sendEnabled||!route.selectedChatId||route.view!=='chat'||!window.matchMedia('(min-width: 701px)').matches||state.settingsOpen)return;state.activePane='right';state.keyboardNavActive=false;requestAnimationFrame(()=>{if(route.view!=='chat'||state.chatPreparing||state.chatPickerOpen||state.settingsOpen||route.imageViewer||$('#chatControls')?.mode||document.querySelector('dialog[open]'))return;$('#composer')?.focusInput();navigation?.updateKeyboardModeIndicator();navigation?.updateActivePane()})}
function wireComposer(){const composer=$('#composer');if(!composer)return;composer.chatId=route.selectedChatId;composer.blocked=state.chatPreparing}
function syncSettings(){const el=$('#settings');if(!el)return;el.version=appStore.version;el.releaseUpdate=appStore.update;el.status=appStore.connection;el.followNewMessages=appStore.followNewMessages;el.readMode=appStore.readMode;el.mirrorOnly=appStore.mirrorOnly;el.pushEnabled=appStore.device.pushEnabled;el.pushTestEnabled=Boolean(appStore.pushStatus?.test_enabled);el.pushSubscriptions=appStore.pushStatus?.subscriptions||0;el.installAvailable=Boolean(appStore.device.installPrompt);el.standalone=appStore.device.isStandalone}
function renderSettings(){const el=$('#settings');if(!el)return;el.hidden=!state.settingsOpen;for(const node of app.querySelectorAll('.sidebar,.conversation,.sidebar-resize'))node.inert=state.settingsOpen;wireSettings(el);syncSettings()}
function openSettings(){
 if(state.settingsOpen)return;
 viewHistory.openOverlay('settings');
 void reconcileUnread().then(()=>{syncSettings();renderUpdateNotice()}).catch(()=>{});settingsReturnFocus=document.activeElement;state.settingsOpen=true;renderSettings();requestAnimationFrame(()=>$('#settings')?.querySelector('.modal-head .icon-btn')?.focus())}
function removeSettingsKeyHandler(){if(settingsKeyHandler){document.removeEventListener('keydown',settingsKeyHandler);settingsKeyHandler=null}}
function closeSettings(){
 if(!state.settingsOpen)return;
 if(viewHistory.current().overlay==='settings')viewHistory.closeOverlay();
 removeSettingsKeyHandler();state.settingsOpen=false;if($('#settings'))$('#settings').confirmUnlink=false;renderSettings();requestAnimationFrame(()=>{if(settingsReturnFocus?.isConnected)settingsReturnFocus.focus();else $('#settingsBtn')?.focus();settingsReturnFocus=null;markVisibleChatRead()})}
function reconnectWhatsApp(){appStore.connection={...appStore.connection,state:'reconnecting',qr:null,error:null};renderShell();apiJson('/api/whatsapp/reconnect',{method:'POST'}).catch(err=>{appStore.connection={...appStore.connection,state:'error',error:err.message||'Reconnect request failed.'};renderShell()})}
function wireShell(){
  conversation?.wireMessageList($('#messages'));navigation?.wireShell();
  const once=(id,event,handler)=>{const el=$(id);if(el&&!el.dataset.shellWired){el.addEventListener(event,handler);el.dataset.shellWired='true'}};
  once('#back','click',()=>{if(route.view==='gallery'&&!route.imageViewer){if(!viewHistory.closeGallery())returnFromGallery();return}backToSelection()});
  once('#messages','message-notice',event=>showToast(event.detail.message,event.detail.kind));
  once('#composer','image-sent',event=>followSentImage(event.detail));
  const messages=$('#messages');if(messages&&!messages.dataset.imageWired){messages.dataset.imageWired='true';messages.addEventListener('outbox-preview-ready',e=>sessionOutbox.completePreview(e.detail.id));messages.addEventListener('outbox-retry',event=>{if(appStore.connection.state==='connected'&&appStore.sendEnabled&&!appStore.mirrorOnly)void sessionOutbox.retry(event.detail.id)});messages.addEventListener('image-open',event=>openImageViewer(event.detail));for(const event of ['animationend','animationcancel'])messages.addEventListener(event,e=>{if(e.target===messages&&e.animationName==='chat-message-enter')app.classList.remove('chat-revealing')})}
  once('#settingsBtn','click',openSettings);
  once('#applyAppUpdate','click',()=>{
    if(sessionDrafts.hasUnpersistedImages()&&!window.confirm('Reload Wisp and discard unsent image drafts?'))return;
    pwa.applyUpdate();
  });
  once('#dismissAppUpdate','click',()=>pwa.dismissUpdate());
  once('#newMessages','click',()=>conversation.scrollBottom());
  once('#mediaBtn','click',()=>{rememberPosition();$('#messages')?.closePanel(false);$('#composer')?.closePicker();return gallery.open('media')});
  once('#connectionView','connection-reconnect',reconnectWhatsApp);
  const handle=$('#sidebarResize');if(handle&&!handle.dataset.wired){handle.dataset.wired='true';installSidebarResize(app,handle)}
  wireSettings($('#settings'));wireComposer();
}
function installSettingsKeys(){removeSettingsKeyHandler();if(!state.settingsOpen)return;settingsKeyHandler=e=>{if(e.key==='Escape'){e.preventDefault();closeSettings()}};document.addEventListener('keydown',settingsKeyHandler)}
function wireSettings(el=$('#settings')){if(!el)return;if(el.dataset.wired){if(state.settingsOpen)installSettingsKeys();return};el.dataset.wired='true';installSettingsKeys();el.addEventListener('settings-close',()=>closeSettings());el.addEventListener('follow-change',e=>{saveConfig({followNewMessages:e.detail}).catch(()=>showToast('Could not save setting.'))});el.addEventListener('read-mode-change',async e=>{el.readModeBusy=true;try{await saveConfig({readMode:e.detail})}catch{syncSettings();showToast('Could not save read setting.')}finally{el.readModeBusy=false}});el.addEventListener('settings-refresh',resume);el.addEventListener('settings-reconnect',()=>{closeSettings();reconnectWhatsApp()});el.addEventListener('settings-unlink',async()=>{closeSettings();stopSending();chatRequests.cancel();hadConnection=false;messages.leave(route.selectedChatId);route.selectedChatId=null;appStore.connection={...appStore.connection,state:'disconnecting',qr:null,error:null};renderShell();try{await apiJson('/api/whatsapp/logout',{method:'POST'});resetAccount()}catch{appStore.connection={...appStore.connection,state:'error',error:'Could not unlink WhatsApp.'};renderShell()}});el.addEventListener('push-toggle',()=>pwa.togglePush().catch(err=>showToast(err?.message||'Could not update push notifications.')));el.addEventListener('install-app',()=>pwa.installApp())}

async function handleLaunchTarget(){
  if(!account||leaving)return;
  const {chat,message}=consumeLaunchTarget(window)??{};
  if(chat){if(message)await openMessage(chat,message);else await selectChat(chat);return}
  const saved=viewHistory.current();
  if(saved.searchMessage){await openMessage(saved.chatId,saved.searchMessage,null,{preserveHistory:true});return}
  if(saved.chatId){await selectChat(saved.chatId,{restore:true});if(saved.view==='image'&&saved.image)openImageViewer(saved.image,{history:false});if(saved.view==='gallery')await gallery.open(saved.kind,{history:false});if(saved.overlay==='search')await $('#chatSearch')?.open(saved.chatId)}
}
conversation=createConversation({app,state,messages,route,appStore,chatStore,apiJson,chatSignal:()=>chatLoadToken,onRetryMedia:retryMedia,onReply:selectReply,onReaction:setReaction,onQuote:openQuote});
gallery=createGallery({app,route,apiJson,onViewChange:renderShell,onOpen:kind=>viewHistory.openGallery(route.selectedChatId,kind),openMessage});
navigation=createNavigation({app,state,route,appStore,chatStore,selectChat,openMessage,focusComposer,onError:message=>showToast(message)});
async function restoreView(target){
  if(target.overlay==='settings'){openSettings();return}
  if(state.settingsOpen){
    closeSettings();
    if((target.chatId??null)===route.selectedChatId||appStore.connection.state==='disconnecting')return;
  }
  if(target.overlay!=='new')hideChatPicker();
  if(target.overlay!=='search')$('#chatSearch')?.hide();
  if(target.searchMessage){
    await openMessage(target.chatId,target.searchMessage,null,{preserveHistory:true});
    return;
  }
  if(!target.overlay)$('#chatControls')?.hide();
  const overlay=['new','menu','mute','close'].includes(target.overlay)?target.overlay:null;
  if(target.view==='overview'){if(route.selectedChatId||app.classList.contains('open'))backToSelection(true);else renderShell({refreshMessages:false});if(overlay)showChatControls(overlay);return}
  dismissImageViewer();
  if(route.selectedChatId!==target.chatId)await selectChat(target.chatId,{restore:true});
  if(viewHistory.current().chatId!==target.chatId||viewHistory.current().view!==target.view)return;
  if(target.view==='gallery')await gallery.open(target.kind,{history:false});
  else if(route.view==='gallery')returnFromGallery();
  if(target.view==='image'&&target.image)openImageViewer(target.image,{history:false});
  if(target.overlay==='search')await $('#chatSearch')?.open(target.chatId);
  if(overlay)showChatControls(overlay);
  else markVisibleChatRead();
}
function observeOutbox(){sessionOutbox.subscribe(({type,entry})=>{
  if(type==='acknowledged'&&entry){
    void apiJson(`/api/chats/${encodeURIComponent(entry.chatId)}/messages/${encodeURIComponent(entry.serverId||entry.id)}/context`).then(rows=>{
      if(route.selectedChatId!==entry.chatId)return;
      const anchor=conversation.captureScrollAnchor(),bottom=conversation.isNearBottom();
      messages.merge(entry.chatId,rows??[]);
      void conversation.renderMessages().then(()=>{if(route.selectedChatId!==entry.chatId)return;if(bottom)conversation.scrollBottom();else conversation.restoreScrollAnchor(anchor)});
    }).catch(()=>{});
  }
  if(!route.selectedChatId||route.view!=='chat'||state.chatPreparing||(entry&&entry.chatId!==route.selectedChatId))return;
  const chat=route.selectedChatId,anchor=conversation.captureScrollAnchor(),bottom=conversation.isNearBottom();
  void conversation.renderMessages().then(()=>{if(route.selectedChatId!==chat||route.view!=='chat')return;if(type==='enqueued'||bottom)conversation.scrollBottom({initial:true,force:true});else conversation.restoreScrollAnchor(anchor)});
})}
navigation.installGlobalListeners();
pwa=createPwaService({store:appStore,apiJson,onStateChange:()=>{if(state.settingsOpen)renderSettings()},onError:message=>showToast(message),
 onUpdateChange:(available,applying)=>{
   if(appUpdateAvailable===available&&appUpdateApplying===applying)return;
   appUpdateAvailable=available;appUpdateApplying=applying;renderUpdateNotice();
 }});

let stopLive,started=false,connectionEpoch=0;
const synchronize=createSync(async()=>{
 if(leaving)return;
 const version=liveVersion,epoch=connectionEpoch;
 const status=await apiJson('/api/status',{retry:false});
 if(leaving||epoch!==connectionEpoch)return;
 const verified=verifyAccount(status.whatsapp);
 if(leaving)return;
 appStore.applyStatus(status);
 if(!verified){
  appStore.sendEnabled=false;
  if(status.whatsapp.state==='connected')appStore.connection={state:'error',error:'Account identity unavailable.'};
  renderShell();return;
 }
 for(const p of status.chat_states??[])applyChatState(p);
 const [config,chats]=await Promise.all([apiJson('/api/config',{retry:false}),apiJson('/api/chats',{retry:false})]);
 if(leaving||epoch!==connectionEpoch)return;
 if(version===liveVersion){applyConfig(config);chatStore.replace(chats)}
 else {void synchronize().catch(()=>{})}
 scheduleMuteRefresh();renderShell({refreshMessages:false});
 if(started){
  messages.invalidateInactive();
  await refreshSelectedMessages();
  if(!leaving&&epoch===connectionEpoch)await syncReactions();
 }
});
let pendingSync;
function reconcileUnread(){
 syncPending=true;
 const task=synchronize();
 if(task===pendingSync)return task;
 pendingSync=task;
 task.then(()=>{
  if(pendingSync!==task)return;
  syncPending=false;markVisibleChatRead();
 },error=>{
  if(error.kind==='auth'){stopSending();appStore.sendEnabled=false;renderShell({refreshMessages:false})}
  if(error.kind==='abort'&&pendingSync===task&&!leaving){syncPending=false;markVisibleChatRead()}
  if(error.kind!=='abort')showToast(error.message||'Refresh failed.');
 });
 return task;
}
function resume(){void reconcileUnread().catch(()=>{})}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')resume()});
window.addEventListener('online',resume);
window.addEventListener('pageshow',e=>{if(e.persisted)resume()});
const handlers={
'error':()=>{if(!liveInterrupted){connectionEpoch++;liveInterrupted=true;stopSending();renderShell({refreshMessages:false})}},
'open':()=>{liveInterrupted=false;if(started)resume()},
'read-reset':next=>readTracker.reset(next.chat_id),
'unread':next=>{applyChatState(next);markVisibleChatRead()},
'chat-state':next=>{applyChatState(next);scheduleChatListRefresh()},
'edit':data=>{liveVersion++;updateEditView(data).catch(console.error)},
'deletion':data=>{liveVersion++;updateDeletionView(data).catch(console.error)},
'reaction':data=>updateReactionView(data).catch(console.error),
'update':update=>{appStore.setRelease(update);syncSettings();renderUpdateNotice()},
'connection':next=>{
 const wasConnected=appStore.connection.state==='connected';
 if(next.state!=='connected'){connectionEpoch++;verifyAccount(next);if(leaving)return}
 else if(next.account&&account&&next.account!==account){resetAccount();return}
 else if(!account||!wasConnected){resume();return}
 appStore.connection=next;renderShell()
},
'config':x=>{liveVersion++;const previous=appStore.mirrorOnly||!appStore.sendEnabled;
 applyConfig(x);
 if(previous!==(appStore.mirrorOnly||!appStore.sendEnabled))renderShell();else syncSettings()},
'message':async m=>{
  if(!account||leaving)return;liveVersion++;
  const localEcho=sessionOutbox.list(m.chat_id).some(e=>(e.serverId||e.id)===m.id);
  sessionOutbox.observe(m);
  const active=route.selectedChatId===m.chat_id&&app.classList.contains('open');
  const timeline=messages.get(m.chat_id);
  const duplicate=!messages.firstLive(m.chat_id,m.id)||timeline?.byId.has(m.id);
  const atBottom=active&&conversation.isNearBottom();
  if(timeline&&!duplicate){
    messages.merge(m.chat_id,[m]);
    if(active&&atBottom&&!state.chatPreparing&&!state.loadingOlder)timeline.trim(500);
    m=timeline.byId.get(m.id)??m;
  }
  if(chatStore.preview(m)){renderChatList();renderConversationHeader()}
  else loadChats({render:false}).then(()=>{renderChatList();renderConversationHeader()}).catch(()=>{});
  if(active){
    if(!duplicate&&route.view==='chat'){
      const token=chatLoadToken;
      await conversation.renderMessages();
      if(token!==chatLoadToken)return;
      const ownImage=imageScrollIntent?.messageId===m.id;
      if(atBottom||ownImage){
        conversation.scrollBottom(ownImage?{initial:true,force:true}:{});
        if(ownImage)imageScrollIntent=null;
      }else if(!localEcho){state.newWhileReading++;conversation.updateNewButton()}
    }
    markVisibleChatRead();
    return;
  }
  const pref=chatStore.chatStates.get(m.chat_id);
  if(duplicate||m.from_me||pref?.closed)return;
  if(!Number.isSafeInteger(pref?.unread_sequence)){chatStore.localUnread(m.chat_id,true);renderChatList()}
  if(appStore.mirrorOnly&&appStore.followNewMessages&&!state.settingsOpen&&!state.chatPickerOpen&&!m.silent&&!chatMuted(pref))selectChat(m.chat_id);
},
'media':async d=>{
  if(!d.chatId||!d.messageId)return;
  messages.change(d.chatId,d.messageId,{media:d});
  if(route.selectedChatId!==d.chatId)return;
  if(route.view==='gallery'){gallery.refresh();return}
  if(route.view!=='chat'||!messages.get(d.chatId)?.byId.has(d.messageId))return;
  const token=chatLoadToken,anchor=conversation.captureScrollAnchor(),atBottom=conversation.isNearBottom();
  await conversation.renderMessages();
  if(token!==chatLoadToken)return;
  if(atBottom&&state.scrollMode!=='prepend')conversation.scrollBottom();
  else conversation.restoreScrollAnchor(anchor);
},
'metadata':()=>loadChats(),
'parse-error':({type,error})=>console.warn(`Invalid SSE ${type} payload`,error),
};
async function init(){
  pwa.start();
  void pwa.refreshPushState();
  try{
    stopLive=connectLiveEvents(handlers);
    await reconcileUnread();started=true;
    renderShell();
    await handleLaunchTarget();
    const overlay=viewHistory.current().overlay;if(overlay==='settings')openSettings();else if(['new','menu','mute','close'].includes(overlay))showChatControls(overlay);
  }catch(err){
    started=true;console.error('Wisp initialization failed',err);
    renderShell();
  }
}
app.addEventListener('keydown',event=>{
  if(state.chatPickerOpen&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='f'){
    event.preventDefault();const input=$('#chatPicker input');input?.focus();input?.select();return;
  }
  if(state.chatPickerOpen&&event.key==='Escape'&&!event.defaultPrevented&&!document.querySelector('dialog[open]')){
    event.preventDefault();event.stopPropagation();void closeChatControls();
  }
});
// Clicking nonfocusable image content can move focus to body, outside #app.
// Capture Escape before sidebar shortcuts consume it, while letting overlays
// handle their own Escape before the image underneath them.
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||event.defaultPrevented||event.isComposing||event.repeat||!route.imageViewer||appStore.connection.state!=='connected')return;
  if(state.chatPickerOpen||state.settingsOpen||document.querySelector('dialog[open]')||$('#messages')?.menu)return;
  event.preventDefault();event.stopPropagation();closeImageViewer();
},true);
app.addEventListener('viewport-layout', () => conversation?.updateNewButton());
await init();
app.addEventListener('composer-resize',()=>conversation.updateNewButton());
}
