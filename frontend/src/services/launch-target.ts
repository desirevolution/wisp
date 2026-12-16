// Push links use query parameters. Fragment links stay on the client.
export function consumeLaunchTarget(win: Window) {
  const url = new URL(win.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const params = fragment.get('chat') ? fragment : url.searchParams;
  const chat = params.get('chat');
  if (!chat) return null;
  const message = params.get('message');
  for (const source of [url.searchParams, fragment]) {
    if (!source.has('chat')) continue;
    source.delete('chat');
    source.delete('message');
    if (source === fragment) url.hash = fragment.toString();
  }
  win.history.replaceState(win.history.state, '', url.href);
  return { chat, message };
}
