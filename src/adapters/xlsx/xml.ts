/**
 * Parses double-quoted XML attributes and decodes their entity references.
 *
 * @param {string} text - Raw attribute-list text from an opening tag.
 * @returns {Record<string, string>} Attribute values keyed by qualified name.
 */
export const parseXmlAttributes = (text: string): Record<string, string> => {
  const attributes: Record<string, string> = {};
  for (const match of text.matchAll(/([\w:.-]+)="([^"]*)"/g)) {
    attributes[requiredCapture(match[1])] = decodeXmlEntities(requiredCapture(match[2]));
  }
  return attributes;
};

/**
 * Narrows a required regular-expression capture without silent fallback.
 *
 * @param {string | undefined} value - Capture returned by a structural XLSX pattern.
 * @returns {string} Defined capture text.
 * @throws {Error} When expected XML structure did not produce a capture.
 */
export const requiredCapture = (value: string | undefined): string => {
  if (value === undefined) throw new Error('Invalid XLSX XML capture');
  return value;
};

/**
 * Reads and entity-decodes the first matching XML element body.
 *
 * @param {string} xml - XML fragment to search.
 * @param {string} tag - Literal element name.
 * @returns {string} Decoded element text, or empty text when absent.
 */
export const readXmlTagText = (xml: string, tag: string): string => {
  const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`);
  return decodeXmlEntities(pattern.exec(xml)?.[1] ?? '');
};

/**
 * Concatenates entity-decoded text nodes from XLSX rich-text runs.
 *
 * @param {string} xml - XML fragment containing zero or more `t` elements.
 * @returns {string} Text runs joined in document order.
 */
export const xmlTextRuns = (xml: string): string => {
  return [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
    .map((match) => decodeXmlEntities(requiredCapture(match[1])))
    .join('');
};

const decodeXmlEntities = (value: string): string => {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_match, digits: string) =>
      String.fromCodePoint(Number.parseInt(digits, 16)),
    )
    .replace(/&#([0-9]+);/g, (_match, digits: string) =>
      String.fromCodePoint(Number.parseInt(digits, 10)),
    )
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
};
