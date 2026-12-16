// One instance per independently replaceable operation. Check signal.aborted
// after awaits as even an already resolved request may have been superseded.
export class ViewRequest {
  #active: AbortController | undefined;

  start(): AbortSignal {
    this.cancel();
    this.#active = new AbortController();
    return this.#active.signal;
  }

  cancel(): void {
    this.#active?.abort();
    this.#active = undefined;
  }
}
