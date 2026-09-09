import { describe, expect, it } from 'vitest';

import { AsyncChannel } from '@services/async-channel';

describe('AsyncChannel', () => {
  it('delivers directly to a waiting reader', async () => {
    const channel = new AsyncChannel<string>();
    const iterator = channel[Symbol.asyncIterator]();
    const read = iterator.next();

    await channel.push('value');

    await expect(read).resolves.toEqual({ done: false, value: 'value' });
  });

  it('preserves undefined as a queued generic value', async () => {
    const channel = new AsyncChannel<undefined>(2);
    await channel.push(undefined);
    channel.close();
    const iterator = channel[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({ done: false, value: undefined });
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
  });

  it('applies backpressure at capacity until a value is consumed', async () => {
    const channel = new AsyncChannel<string>(1);
    let pushed = false;
    const push = channel.push('buffered').then(() => {
      pushed = true;
    });

    await Promise.resolve();
    expect(pushed).toBe(false);
    await expect(channel[Symbol.asyncIterator]().next()).resolves.toEqual({
      done: false,
      value: 'buffered',
    });
    await push;
    expect(pushed).toBe(true);
  });

  it('drains queued values after close, then ends idempotently', async () => {
    const channel = new AsyncChannel<string>();
    await channel.push('queued');
    channel.close();
    channel.close();
    const iterator = channel[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({ done: false, value: 'queued' });
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
    await expect(channel.push('late')).rejects.toThrow('Cannot push to a closed async channel');
  });

  it('resolves pending readers and blocked writers when closed', async () => {
    const readers = new AsyncChannel<string>();
    const read = readers[Symbol.asyncIterator]().next();
    readers.close();
    await expect(read).resolves.toEqual({ done: true, value: undefined });

    const writers = new AsyncChannel<string>(1);
    const write = writers.push('queued');
    writers.close();
    await expect(write).resolves.toBeUndefined();
  });

  it('rejects pending work and later reads with the original failure', async () => {
    const reason = new Error('failed');
    const readers = new AsyncChannel<string>();
    const read = readers[Symbol.asyncIterator]().next();
    readers.fail(reason);
    readers.fail(new Error('ignored'));

    await expect(read).rejects.toBe(reason);
    await expect(readers[Symbol.asyncIterator]().next()).rejects.toBe(reason);
    await expect(readers.push('late')).rejects.toBe(reason);

    const writers = new AsyncChannel<string>(1);
    const write = writers.push('queued');
    writers.fail(reason);
    await expect(write).rejects.toBe(reason);
    await expect(writers[Symbol.asyncIterator]().next()).resolves.toEqual({
      done: false,
      value: 'queued',
    });
    await expect(writers[Symbol.asyncIterator]().next()).rejects.toBe(reason);
  });

  it('wraps non-Error failures with their cause', async () => {
    const channel = new AsyncChannel<string>();
    channel.fail('reason');

    await expect(channel[Symbol.asyncIterator]().next()).rejects.toMatchObject({
      message: 'Async channel failed',
      cause: 'reason',
    });
  });
});
