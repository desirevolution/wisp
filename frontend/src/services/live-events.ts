import type { ServerEvents } from '../lib/api-types.ts';

type PayloadHandlers = {
  [K in keyof ServerEvents]: (data: ServerEvents[K]) => void | Promise<void>;
};
type Handlers = PayloadHandlers & {
  open: () => void;
  error: () => void;
  'parse-error': (event: { type: string; error: unknown }) => void;
};
export function connectLiveEvents(handlers: Handlers, url = '/api/events') {
  const callbacks: PayloadHandlers = handlers;
  const source = new EventSource(url);
  source.addEventListener('open', handlers.open);
  source.addEventListener('error', handlers.error);
  function listen<K extends keyof ServerEvents>(type: K) {
    source.addEventListener(type, (event: MessageEvent) => {
      let data: ServerEvents[K];
      try {
        data = JSON.parse(event.data);
      } catch (error) {
        handlers['parse-error']({ type, error });
        return;
      }
      Promise.resolve(callbacks[type](data)).catch(console.error);
    });
  }
  for (const key of Object.keys(handlers)) {
    if (key !== 'open' && key !== 'error' && key !== 'parse-error')
      listen(key as keyof ServerEvents);
  }
  return () => source.close();
}
