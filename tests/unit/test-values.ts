export const throwValue = (value: unknown): never => {
  const iterator = (function* () {
    yield undefined;
  })();
  iterator.next();
  iterator.throw(value);
  throw new Error('Iterator.throw returned unexpectedly');
};
