/**
 * Formats a Date using local calendar fields at whole-second precision.
 *
 * @param {Date} value - Driver date whose local timezone fields must be preserved.
 * @returns {string} `YYYY-MM-DD HH:mm:ss` text.
 */
export const localDateTimeText = (value: Date): string => {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  const hours = String(value.getHours()).padStart(2, '0');
  const minutes = String(value.getMinutes()).padStart(2, '0');
  const seconds = String(value.getSeconds()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
};
