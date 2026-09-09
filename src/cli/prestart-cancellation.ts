/** Settles lazy workflow status when cancellation happens before generator cleanup exists. */
export const withPrestartCancellation = <T>(
  output: AsyncGenerator<T, void>,
  cancel: (error: unknown) => void,
): AsyncIterableIterator<T> => {
  let started = false;
  const iterator: AsyncIterableIterator<T> = {
    [Symbol.asyncIterator]: () => iterator,
    next: () => {
      started = true;
      return output.next();
    },
    return: () => {
      if (!started) cancel(new Error('CSV output cancelled'));
      return output.return();
    },
    throw: (error: unknown) => {
      if (!started) cancel(error);
      return output.throw(error);
    },
  };
  return iterator;
};
