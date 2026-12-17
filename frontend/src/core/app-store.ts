import type { Config, Connection, Status } from '../lib/api-types.ts';
import { Store } from './store.ts';

interface DeviceState {
  pushEnabled: boolean;
  installPrompt: Event | null;
  isStandalone: boolean;
}

export class AppStore extends Store {
  version = 'dev';
  update: Status['update'] = null;
  pushStatus: Partial<Status['push']> = {};
  #connection: Connection = {
    state: 'starting',
    account: null,
    qr: null,
    error: null,
    errorCode: null,
  };
  sendEnabled = false;
  mirrorOnly = false;
  followNewMessages = false;
  readMode: Config['readMode'] = 'wisp';
  device: DeviceState;

  constructor(isStandalone = false) {
    super();
    this.device = { pushEnabled: false, installPrompt: null, isStandalone };
  }

  get connection() {
    return this.#connection;
  }
  set connection(value: Connection) {
    if (value === this.#connection) return;
    this.#connection = value;
    this.notify();
  }

  get isConnected() {
    return this.connection.state === 'connected';
  }

  // Configuration survives a disconnect. Network actions also require a connection.
  get sendingAllowed() {
    return this.sendEnabled && !this.mirrorOnly;
  }

  get canSend() {
    return this.isConnected && this.sendingAllowed;
  }

  applyStatus(status: Status) {
    this.version = status.version || 'dev';
    this.update = status.update;
    this.pushStatus = status.push ?? {};
    this.#connection = status.whatsapp;
    this.sendEnabled = Boolean(status.send?.enabled);
    this.notify();
  }

  applyConfig(config: Partial<Config>) {
    const send = config.sendEnabled ?? this.sendEnabled;
    const mirror = config.mirrorOnly ?? this.mirrorOnly;
    const follow = config.followNewMessages ?? this.followNewMessages;
    const mode = config.readMode ?? this.readMode;
    if (
      send === this.sendEnabled &&
      mirror === this.mirrorOnly &&
      follow === this.followNewMessages &&
      mode === this.readMode
    )
      return false;
    this.sendEnabled = send;
    this.mirrorOnly = mirror;
    this.followNewMessages = follow;
    this.readMode = mode;
    this.notify();
    return true;
  }

  setRelease(value: Status['update']) {
    this.update = value;
    this.notify();
  }

  updateDevice(patch: Partial<DeviceState>) {
    this.device = { ...this.device, ...patch };
    this.notify();
  }
}
