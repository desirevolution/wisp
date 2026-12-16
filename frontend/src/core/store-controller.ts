import type { ReactiveController, ReactiveControllerHost } from 'lit';
import type { Store } from './store.ts';

export class StoreController implements ReactiveController {
  #host: ReactiveControllerHost;
  #store: Pick<Store, 'subscribe'> | undefined;
  #connected = false;
  #unsubscribe: (() => void) | undefined;

  constructor(host: ReactiveControllerHost, store?: Pick<Store, 'subscribe'>) {
    this.#host = host;
    this.#store = store;
    host.addController(this);
  }

  bind(store: Pick<Store, 'subscribe'> | undefined) {
    if (this.#store === store) return;
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#store = store;
    if (this.#connected) this.hostConnected();
  }

  hostConnected() {
    this.#connected = true;
    if (this.#unsubscribe || !this.#store) return;
    this.#unsubscribe = this.#store.subscribe(() => this.#host.requestUpdate());
    // Changes while detached are not delivered to this host.
    this.#host.requestUpdate();
  }

  hostDisconnected() {
    this.#connected = false;
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }
}
