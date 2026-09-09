import { posix } from 'node:path';

import type { WorkbookSheetReference } from '@adapters/xlsx/types';
import { parseXmlAttributes, requiredCapture, xmlTextRuns } from '@adapters/xlsx/xml';

/**
 * Resolves workbook sheet names to normalized worksheet ZIP member paths.
 *
 * Missing relationship targets fall back to Excel's conventional sheet numbering.
 *
 * @param {string} workbookXml - Complete workbook XML member.
 * @param {string} relsXml - Complete workbook relationships XML member.
 * @returns {WorkbookSheetReference[]} Sheet references in workbook order.
 */
export const parseWorkbookSheets = (
  workbookXml: string,
  relsXml: string,
): WorkbookSheetReference[] => {
  const relationships = parseWorkbookRelationships(relsXml);
  const sheets: WorkbookSheetReference[] = [];
  for (const match of workbookXml.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const attributes = parseXmlAttributes(requiredCapture(match[1]));
    const relationshipId = attributes['r:id'];
    sheets.push({
      name: attributes.name ?? '',
      path:
        (relationshipId ? relationships.get(relationshipId) : undefined) ??
        `xl/worksheets/sheet${sheets.length + 1}.xml`,
    });
  }
  return sheets;
};

const parseWorkbookRelationships = (xml: string): Map<string, string> => {
  const relationships = new Map<string, string>();
  for (const match of xml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const attributes = parseXmlAttributes(requiredCapture(match[1]));
    if (attributes.Id && attributes.Target) {
      relationships.set(attributes.Id, normalizeWorkbookTarget(attributes.Target));
    }
  }
  return relationships;
};

const normalizeWorkbookTarget = (target: string): string => {
  if (target.startsWith('/')) return target.slice(1);
  if (target.startsWith('xl/')) return target;
  return posix.normalize(posix.join('xl', target));
};

/**
 * Reads the zero-based active worksheet from workbook view metadata.
 *
 * @param {string} workbookXml - Complete workbook XML member.
 * @returns {number | undefined} Non-negative active index, or undefined when absent or invalid.
 */
export const parseActiveSheetIndex = (workbookXml: string): number | undefined => {
  const workbookView = /<workbookView\b([^>]*)\/?>/.exec(workbookXml);
  if (!workbookView) return undefined;
  const activeTab = Number(parseXmlAttributes(requiredCapture(workbookView[1])).activeTab);
  return Number.isInteger(activeTab) && activeTab >= 0 ? activeTab : undefined;
};

/**
 * Decodes the XLSX shared-string table, including rich-text runs.
 *
 * @param {string} xml - Complete shared strings XML member.
 * @returns {string[]} Decoded strings in shared-string index order.
 */
export const parseSharedStrings = (xml: string): string[] => {
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) =>
    xmlTextRuns(requiredCapture(match[1])),
  );
};
