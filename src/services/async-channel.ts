/** Bounded asynchronous queue that applies backpressure to producers. */
export class AsyncChannel<T> implements AsyncIterable<T> {
  readonly #capacity: number;
  readonly #queue: T[] = [];
  readonly #readers: Array<{
    resolve: (result: IteratorResult<T>) => void;
    reject: (error: Error) => void;
  }> = [];
  readonly #writers: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  #closed = false;
  #error: Error | undefined;

  /**
   * Create an open channel with a bounded number of queued values.
   *
   * @param {number} capacity - Queue length at which producers wait for consumption.
   */
  public constructor(capacity = 16) {
    this.#capacity = capacity;
  }

  /**
   * Deliver a value immediately or wait until bounded queue capacity becomes available.
   *
   * @param {T} value - Value transferred without cloning.
   * @returns {Promise<void>} Completion after delivery or backpressure release.
   * @throws {Error} When channel is closed or failed.
   */
  public async push(value: T): Promise<void> {
    if (this.#error) throw this.#error;
    if (this.#closed) throw new Error('Cannot push to a closed async channel');
    const reader = this.#readers.shift();
    if (reader) {
      reader.resolve({ done: false, value });
      return;
    }
    this.#queue.push(value);
    if (this.#queue.length >= this.#capacity) {
      await new Promise<void>((resolve, reject) => {
        this.#writers.push({ resolve, reject });
      });
    }
  }

  /**
   * Finish pending readers and release blocked writers without discarding queued values.
   *
   * @returns {void}
   */
  public close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const reader of this.#readers.splice(0)) reader.resolve({ done: true, value: undefined });
    for (const writer of this.#writers.splice(0)) writer.resolve();
  }

  /**
   * Close channel exceptionally and reject every pending operation with one error.
   *
   * @param {unknown} error - Failure propagated to consumers and blocked producers.
   * @returns {void}
   */
  public fail(error: unknown): void {
    if (this.#closed) return;
    const reason =
      error instanceof Error ? error : new Error('Async channel failed', { cause: error });
    this.#error = reason;
    this.#closed = true;
    for (const reader of this.#readers.splice(0)) reader.reject(reason);
    for (const writer of this.#writers.splice(0)) writer.reject(reason);
  }

  /**
   * Create an iterator consuming queued values in insertion order.
   *
   * @returns {AsyncIterator<T>} Channel-backed asynchronous iterator.
   */
  public [Symbol.asyncIterator](): AsyncIterator<T> {
    return { next: () => this.#next() };
  }

  #next(): Promise<IteratorResult<T>> {
    if (this.#queue.length > 0) {
      const value = this.#queue.shift() as T;
      this.#writers.shift()?.resolve();
      return Promise.resolve({ done: false, value });
    }
    if (this.#error) return Promise.reject(this.#error);
    if (this.#closed) return Promise.resolve({ done: true, value: undefined });
    return new Promise((resolve, reject) => {
      this.#readers.push({ resolve, reject });
    });
  }
}
