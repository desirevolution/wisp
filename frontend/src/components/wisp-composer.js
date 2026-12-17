import { replyThumbnail } from '../lib/reply-thumbnail.js';
import { LitElement, html } from 'lit';
import { icon } from '../lib/icons.js';
import { live } from 'lit/directives/live.js';
import { emojiMatch, rememberEmoji } from '../lib/emoji.js';
import { mediaLabel } from '../lib/utils.js';
import { sessionOutbox } from '../services/outbox.js';
import { sessionDrafts } from '../core/drafts.js';
import { prepareCameraImage } from '../services/camera-image.js';
import './wisp-emoji-picker.js';

export class WispComposer extends LitElement {
  static properties = { blocked:{type:Boolean}, chatId: { attribute: false }, pickerOpen: { state: true }, completion: { state: true }, completionIndex: { state: true } };
  constructor() {
    super(); this.blocked=false; this.chatId = null; this.pickerOpen = false; this.completion = null; this.completionIndex = 0;
    this._pickerKeydown=e=>{if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing&&this.pickerOpen){e.preventDefault();e.stopPropagation();this.closePicker();this.querySelector('#emojiBtn')?.focus({preventScroll:true})}};
    this._outside = e => { if (this.pickerOpen && !e.composedPath().includes(this)) this.closePicker(); };
  }
  createRenderRoot() { return this; }
  connectedCallback() {
    super.connectedCallback(); this.addEventListener('keydown',this._pickerKeydown); document.addEventListener('pointerdown', this._outside);
    // Include replies, attachments and multiline drafts in the popup height budget.
    if (typeof ResizeObserver !== 'undefined') {
      this._sizeObserver = new ResizeObserver(([entry]) => {
        this.style.setProperty('--composer-height', Math.ceil(entry.contentRect.height) + 'px');
      });
      this._sizeObserver.observe(this);
    }
    this._unsubscribe = sessionDrafts.subscribe(chat => { if (chat === this.chatId) this.requestUpdate(); });
  }
  disconnectedCallback() { this._sizeObserver?.disconnect(); this.removeEventListener('keydown',this._pickerKeydown); document.removeEventListener('pointerdown', this._outside); this._unsubscribe?.(); super.disconnectedCallback(); }
  closePicker() {
    if(!this.pickerOpen)return;
    this.pickerOpen=false;
  }
  togglePicker() {
    if(this.pickerOpen){this.closePicker();return}
    this._hideCompletion();this.pickerOpen=true;
  }
  get input() { return this.querySelector('#composerInput'); }
  get draft() { return sessionDrafts.get(this.chatId); }
  focusInput() { if(this.blocked)return;this.input?.focus({ preventScroll: true }); }
  setReply(message) {
    if (!this.chatId || this.draft.sending) return;
    sessionDrafts.update(this.chatId, { reply: { message_id: message.id, sender_name: message.from_me ? 'You' : (message.sender_name || 'Unknown sender'), body: message.body, type: message.type, media_id: message.media_id }, error: '' });
    this.updateComplete.then(() => this.focusInput());
  }
  cancelReply() { if (!this.draft.sending) sessionDrafts.update(this.chatId, { reply: null }); }
  _hideCompletion() { this.completion = null; this.completionIndex = 0; }
  _onInput() {
    sessionDrafts.update(this.chatId, { text: this.input.value });
    this.completion = emojiMatch(this.input);
    this.completionIndex = Math.min(this.completionIndex, (this.completion?.items.length || 1) - 1);
  }
  _insertEmoji(emoji) {
    const input = this.input; if (!input || this.draft.sending) return;
    const a = input.selectionStart ?? input.value.length, b = input.selectionEnd ?? a;
    input.setRangeText(emoji, a, b, 'end'); rememberEmoji(emoji); this._onInput(); this._hideCompletion(); this.closePicker(); input.focus();
  }
  _acceptCompletion() {
    if (!this.completion) return;
    const emoji = this.completion.items[this.completionIndex].emoji;
    this.input.setRangeText(emoji, this.completion.start, this.completion.end, 'end');
    rememberEmoji(emoji); this._onInput(); this._hideCompletion(); this.focusInput();
  }
  _onKeydown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (this.completion) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); this.completionIndex = (this.completionIndex + (e.key === 'ArrowDown' ? 1 : -1) + this.completion.items.length) % this.completion.items.length; return; }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this._acceptCompletion(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this._hideCompletion(); return; }
    }
    if (e.key === 'Escape' && (this.pickerOpen || this.draft.reply)) {
      e.preventDefault(); e.stopPropagation(); if (this.pickerOpen) this.closePicker(); else this.cancelReply(); return;
    }
    if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(min-width: 801px)').matches) { e.preventDefault(); void this.send(); }
  }
  _attachImage(file) {
    if (this.blocked || !this.chatId || this.draft.sending || !file) return;
    let error = '';
    if (!['image/png', 'image/jpeg'].includes(file.type)) error = 'Choose a PNG or JPEG image.';
    else if (!file.size || file.size > 10 * 1024 * 1024) error = 'Image must be between 1 byte and 10 MiB.';
    if (error) { sessionDrafts.update(this.chatId, { error }); return; }
    sessionDrafts.update(this.chatId, { image: { file, url: URL.createObjectURL(file) }, error: '' });
    this._hideCompletion(); this.closePicker();
    this.updateComplete.then(() => this.focusInput());
  }
  _onPaste(e) {
    const files = [...(e.clipboardData?.items || [])].filter(x => x.kind === 'file' && x.type.startsWith('image/')).map(x => x.getAsFile()).filter(Boolean);
    if (!files.length) files.push(...[...(e.clipboardData?.files || [])].filter(x => x.type.startsWith('image/')));
    if (!files.length) return; // Text and image URLs retain normal paste behaviour.
    e.preventDefault(); this._attachImage(files[0]);
  }
  async _onFile(e) {
    const file=e.target.files?.[0],camera=e.target.id==='cameraFile',chat=this.chatId;
    e.target.value='';
    if(!camera||!file){this._attachImage(file);return}
    if(this.blocked||!chat||this.draft.sending||this.draft.preparingImage)return;
    const previousImage=this.draft.image,serverRevision=this.draft.serverRevision;
    sessionDrafts.update(chat,{preparingImage:true,error:''});
    try{
      const prepared=await prepareCameraImage(file);
      if(this.chatId===chat&&this.draft.image===previousImage&&this.draft.serverRevision===serverRevision)this._attachImage(prepared);
    }finally{if(sessionDrafts.get(chat).serverRevision===serverRevision)sessionDrafts.update(chat,{preparingImage:false})}
  }
  removeImage() { if (!this.draft.sending) sessionDrafts.update(this.chatId, { image: null, error: '' }); }
  _imageLoaded(e, url) {
    // Capture intrinsic size when the preview decodes so send() stays
    // synchronous and can never read a not-yet-decoded <img>.
    if (this.draft.image?.url !== url) return;
    const img = e.target;
    this._imageSize = { url, width: img.naturalWidth, height: img.naturalHeight };
  }
  async send() {
    const chat = this.chatId, draft = this.draft, text = draft.text.trim();
    if (this.blocked || !chat || draft.sending || draft.preparingImage || (!text && !draft.image)) return;
    const size = draft.image && this._imageSize?.url === draft.image.url ? this._imageSize : null;
    const image = draft.image ? { file: draft.image.file, width: size?.width || 0, height: size?.height || 0 } : null;
    const {done}=sessionOutbox.enqueue({chatId:chat,text,reply:draft.reply,image,serverRevision:draft.serverRevision});
    sessionDrafts.update(chat,{text:'',reply:null,image:null,error:''});
    this.closePicker();this._hideCompletion();
    await this.updateComplete;
    if(this.chatId===chat&&window.matchMedia('(min-width:801px)').matches&&[this.input,this.querySelector('#sendBtn')].includes(document.activeElement))this.focusInput();
    return done;
  }

  updated() {
    const input = this.input;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    this.dispatchEvent(new CustomEvent('composer-resize', { bubbles: true }));
  }
  render() {
    const d = this.draft;
    return html`<div class="composer-wrap">
      ${d.image ? html`<div class="image-draft"><img src=${d.image.url} alt="Image to send" @load=${e=>this._imageLoaded(e,d.image.url)}><div><b>${d.sending?'Sending image…':'Image ready to send'}</b><small>${(d.image.file.size / 1024 / 1024).toFixed(1)} MiB · PNG/JPEG · max. 10 MiB</small></div><button type="button" aria-label="Remove image" title="Remove image" ?disabled=${d.sending || this.blocked} @click=${this.removeImage}>${icon('close')}</button></div>` : null}
      ${d.preparingImage||d.sending?html`<div class="send-progress" role="status"><span class="sync-spinner" aria-hidden="true"></span>${d.preparingImage?'Preparing photo…':d.image?'Sending image… Uploading and waiting for WhatsApp confirmation.':'Sending message…'}</div>`:null}
      ${d.reply ? html`<div class="reply-draft"><div><b>Reply to ${d.reply.sender_name}</b><span>${d.reply.body || mediaLabel(d.reply.type)}</span></div>${replyThumbnail(d.reply)}<button type="button" aria-label="Cancel reply" title="Cancel reply (Escape)" ?disabled=${d.sending || this.blocked} @click=${this.cancelReply}>${icon('close')}</button></div>` : null}
      <div id="emojiPicker" class="emoji-picker" ?hidden=${!this.pickerOpen}>
        <wisp-emoji-picker @emoji-pick=${e => this._insertEmoji(e.detail.emoji)} @picker-close=${() => { this.closePicker(); this.focusInput(); }}></wisp-emoji-picker>
      </div>
      <div id="emojiComplete" class="emoji-complete" ?hidden=${!this.completion}>
        ${this.completion?.items.map((x, i) => html`<button type="button" class=${i === this.completionIndex ? 'active' : ''} @mousedown=${e => { e.preventDefault(); this.completionIndex = i; this._acceptCompletion(); }}><span>${x.emoji}</span><small>:${x.names[0]}:</small></button>`)}
      </div>
      <input id="imageFile" type="file" accept="image/png,image/jpeg" hidden ?disabled=${d.sending || this.blocked} @change=${this._onFile}>
      <input id="cameraFile" type="file" accept="image/jpeg,image/png" capture="environment" hidden ?disabled=${d.sending || this.blocked} @change=${this._onFile}>
      <div class="composer">
        <button class="image-btn" type="button" aria-label="Choose image" title="Choose image (PNG/JPEG, max. 10 MiB)" ?disabled=${d.sending || this.blocked} @click=${() => this.querySelector('#imageFile')?.click()}>${icon('image')}</button>
        <button class="image-btn camera-btn" type="button" aria-label="Take photo" title="Take photo" ?disabled=${d.sending || this.blocked} @click=${() => this.querySelector('#cameraFile')?.click()}>${icon('camera')}</button>
        <button id="emojiBtn" class="emoji-btn" type="button" aria-label="Emoji" title="Emoji" ?disabled=${d.sending || this.blocked} @click=${this.togglePicker}>${icon('smile')}</button>
        <textarea id="composerInput" rows="1" maxlength="4000" placeholder=${d.image ? "Image caption (optional)" : "Message"} aria-label=${d.image ? "Image caption" : "Message"} .value=${live(d.text)} ?disabled=${d.sending || this.blocked} @paste=${this._onPaste} @input=${this._onInput} @keydown=${this._onKeydown}></textarea>
        <button id="sendBtn" class="send-btn" type="button" aria-label="Send" title="Send" @pointerdown=${e=>{if(e.pointerType==='touch'&&document.activeElement===this.input)e.preventDefault()}} ?disabled=${d.sending || d.preparingImage || this.blocked || (!d.text.trim() && !d.image)} @click=${this.send}>${d.sending?html`<span class="sync-spinner" aria-hidden="true"></span>`:icon('send')}</button>
      </div>
      <div id="sendError" class="send-error" role="alert" ?hidden=${!d.error}>${d.error}</div>
    </div>`;
  }
}
customElements.define('wisp-composer', WispComposer);
