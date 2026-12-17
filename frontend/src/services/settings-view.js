// The route owns overlay history. Keep focus and modal lifetime together.
export function createSettingsView({app, state, appStore, viewHistory, refresh, onClose}) {
  const panel = () => app.querySelector('#settings');
  let returnFocus = null;

  function sync() {
    const el = panel();
    if (!el) return;
    Object.assign(el, {
      version: appStore.version,
      releaseUpdate: appStore.update,
      status: appStore.connection,
      followNewMessages: appStore.followNewMessages,
      readMode: appStore.readMode,
      mirrorOnly: appStore.mirrorOnly,
      pushEnabled: appStore.device.pushEnabled,
      pushTestEnabled: Boolean(appStore.pushStatus?.test_enabled),
      pushSubscriptions: appStore.pushStatus?.subscriptions || 0,
      installAvailable: Boolean(appStore.device.installPrompt),
      standalone: appStore.device.isStandalone,
    });
  }

  function setOpen(open) {
    state.settingsOpen = open;
    panel().hidden = !open;
    for (const node of app.querySelectorAll('.sidebar,.conversation,.sidebar-resize')) node.inert = open;
  }

  function escape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    event.preventDefault();
    close();
  }

  function open() {
    if (state.settingsOpen) return;
    viewHistory.openOverlay('settings');
    returnFocus = document.activeElement;
    setOpen(true);
    sync();
    document.addEventListener('keydown', escape);
    refresh();
    requestAnimationFrame(() => {
      if (state.settingsOpen) panel()?.querySelector('.modal-head .icon-btn')?.focus();
    });
  }

  function close() {
    if (!state.settingsOpen) return;
    if (viewHistory.current().overlay === 'settings') viewHistory.closeOverlay();
    document.removeEventListener('keydown', escape);
    setOpen(false);
    panel().confirmUnlink = false;
    requestAnimationFrame(() => {
      if (state.settingsOpen) return;
      (returnFocus?.isConnected ? returnFocus : app.querySelector('#settingsBtn'))?.focus();
      returnFocus = null;
      onClose();
    });
  }

  return {open, close, sync};
}
