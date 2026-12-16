import { ViewRequest } from '../lib/view-request.ts';
export function createGallery({ app, route, apiJson, openMessage, onViewChange = () => {}, onOpen = () => {} }) {
  const $ = selector => app.querySelector(selector);
  const requests = new ViewRequest();

  function ensureGallery() { const el=$('#gallery'); wire(el); return el; }

  function wire(el = $('#gallery')) {
    if (!el || el.tagName !== 'WISP-GALLERY' || el.dataset.wired) return;
    el.dataset.wired = 'true';
    el.addEventListener('gallery-kind', event => open(event.detail.kind));
    el.addEventListener('gallery-jump', event => {
      if (route.selectedChatId) openMessage(route.selectedChatId, event.detail.messageId);
    });
  }

  async function render({ loading = false, rows = [], error = '' } = {}) {
    const el = ensureGallery();
    if (!el) return null;
    el.kind = route.galleryKind;
    el.rows = rows;
    el.loading = loading;
    el.error = error;
    el.requestUpdate();
    await el.updateComplete;
    return el;
  }

  async function open(kind = route.galleryKind || 'media', { history = true } = {}) {
    if (!route.selectedChatId) return;
    const changed=route.view!=='gallery';
    route.view = 'gallery';
    route.galleryKind = kind;
    if(history)onOpen(kind);
    if(changed)onViewChange();
    const signal = requests.start();
    const chatId = route.selectedChatId;
    await render({ loading: true });
    if (signal.aborted) return;
    const url = kind === 'links'
      ? `/api/chats/${encodeURIComponent(chatId)}/links?limit=100`
      : `/api/chats/${encodeURIComponent(chatId)}/media?kind=${encodeURIComponent(kind)}&limit=100`;
    try {
      const rows = await apiJson(url, { signal });
      if (signal.aborted || route.selectedChatId !== chatId || route.view !== 'gallery' || route.galleryKind !== kind) return;
      await render({ rows });
    } catch (error) {
      if (signal.aborted || route.view !== 'gallery') return;
      console.error('Gallery load failed', error);
      await render({ error: 'Could not load gallery.' });
    }
  }

  function refresh() {
    if (route.view === 'gallery' && route.selectedChatId) return open(route.galleryKind);
  }

  function cancel() { requests.cancel(); }

  return { open, refresh, render, wire, cancel };
}
