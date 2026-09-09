/**
 * Validate that Intl can resolve a requested locale for typed-number parsing.
 *
 * @param {string} locale - Underscore or hyphen separated locale identifier.
 * @returns {void}
 * @throws {Error} When syntax is invalid or no supported locale matches.
 */
export const validateTypedLocale = (locale = 'en_US'): void => {
  resolveTypedLocale(locale);
};

/**
 * Resolve locale-specific grouping and decimal separators using Latin digits.
 *
 * @param {string} locale - Intl-compatible locale identifier.
 * @returns {{ group: string; decimal: string }} Separators emitted by Intl.NumberFormat.
 */
export const localeSymbols = (locale: string): { group: string; decimal: string } => {
  const parts = new Intl.NumberFormat(locale, {
    numberingSystem: 'latn',
    useGrouping: true,
  }).formatToParts(12345.6);
  return {
    group: parts.find((part) => part.type === 'group')?.value as string,
    decimal: parts.find((part) => part.type === 'decimal')?.value as string,
  };
};

/** Cache from user locale spelling to resolved Intl locale identifier. */
export const TYPED_LOCALE_CACHE = new Map<string, string>();

/**
 * Normalize and validate a locale with deterministic language/script/region matching.
 *
 * @param {string} locale - Underscore or hyphen separated locale identifier.
 * @returns {string} Intl-supported canonical locale.
 * @throws {Error} When input syntax or locale support is invalid.
 */
export const resolveTypedLocale = (locale: string): string => {
  const cached = TYPED_LOCALE_CACHE.get(locale);
  if (cached !== undefined) return cached;
  const identifier = localeIdentifier(locale);
  const candidate = localeComponents(identifier).join('-');
  const supported = Intl.NumberFormat.supportedLocalesOf([candidate], {
    localeMatcher: 'lookup',
  })[0];
  if (
    !supported ||
    !sameMaximizedLocale(candidate, new Intl.NumberFormat(candidate).resolvedOptions().locale)
  ) {
    throw new Error(`UnknownLocaleError: unknown locale '${locale}'`);
  }
  TYPED_LOCALE_CACHE.set(locale, candidate);
  return candidate;
};

const localeIdentifier = (locale: string): string => {
  const identifier = locale.split('@', 1)[0].split('.', 1)[0];
  if (identifier === '') throw new Error('ValueError: empty locale identifier');
  return identifier;
};

const localeComponents = (identifier: string): string[] => {
  const parts = identifier.split('_');
  const language = (parts.shift() as string).toLowerCase();
  if (!/^[a-z]+$/.test(language))
    throw new Error(`ValueError: expected only letters, got '${language}'`);
  const components = [language];
  consumeComponent(parts, components, /^[a-z]{4}$/i);
  consumeComponent(parts, components, /^(?:[a-z]{2}|\d{3})$/i);
  consumeComponent(parts, components, /^(?:\d[a-z0-9]{3}|[a-z][a-z0-9]{4,})$/i);
  if (parts.length > 0)
    throw new Error(`ValueError: '${identifier}' is not a valid locale identifier`);
  return components;
};

const consumeComponent = (parts: string[], components: string[], pattern: RegExp): void => {
  const part = parts[0];
  if (part !== undefined && pattern.test(part)) components.push(parts.shift() as string);
};

/**
 * Compare locales after Intl maximization fills missing script and region subtags.
 *
 * @param {string} left - First canonical locale.
 * @param {string} right - Second canonical locale.
 * @returns {boolean} Whether language, script, and region all match.
 */
export const sameMaximizedLocale = (left: string, right: string): boolean => {
  const leftLocale = new Intl.Locale(left).maximize();
  const rightLocale = new Intl.Locale(right).maximize();
  return (
    leftLocale.language === rightLocale.language &&
    leftLocale.script === rightLocale.script &&
    leftLocale.region === rightLocale.region
  );
};
