/** Error raised for invalid fixed-width schemas, inputs, or options. */
export class FixedWidthError extends Error {
  /**
   * Create a fixed-width conversion error.
   * @param {string} message - Human-readable failure text.
   * @param {ErrorOptions} [options] - Standard error cause options.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'FixedWidthError';
  }
}

/** Error raised when encoded fixed-width input cannot be decoded. */
export class FixedWidthDecodeError extends Error {
  readonly encoding: string;

  /**
   * Create a strict decoding error.
   * @param {string} encoding - Encoding that rejected the input bytes.
   * @param {ErrorOptions} [options] - Standard error cause options.
   */
  constructor(encoding: string, options?: ErrorOptions) {
    super(`UnicodeDecodeError: '${encoding}' codec can't decode input`, options);
    this.name = 'FixedWidthDecodeError';
    this.encoding = encoding;
  }
}

/** Error raised when a value cannot be converted from GeoJSON. */
export class GeoJsonConversionError extends Error {
  /**
   * Create a GeoJSON conversion error.
   * @param {string} message - Human-readable validation failure.
   * @param {ErrorOptions} [options] - Standard error cause options.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'GeoJsonConversionError';
  }
}
