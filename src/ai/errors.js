/**
 * Why the local AI gave nothing. `code` decides what happens next: a model that is absent or busy postpones the work, an answer that cannot be used counts as a failure.
 */
const KINDS = Object.freeze({
  AI_DISABLED: { statusCode: 503, postpone: true, message: 'The local AI is turned off.' },
  AI_MODEL_MISSING: { statusCode: 503, postpone: true, message: 'The configured model is not installed on the local AI server.' },
  AI_UNAVAILABLE: { statusCode: 503, postpone: true, message: 'The local AI server does not answer.' },
  AI_BUSY: { statusCode: 429, postpone: true, message: 'The local AI is busy: try again in a moment.' },
  AI_TIMEOUT: { statusCode: 504, postpone: false, message: 'The local AI took too long.' },
  AI_INVALID_OUTPUT: { statusCode: 502, postpone: false, message: 'The answer of the model does not have the expected form.' },
  AI_INPUT_TOO_LARGE: { statusCode: 413, postpone: false, message: 'The text is too long for the context of the model.' },
  AI_NOT_LOCAL: { statusCode: 503, postpone: true, message: 'This address or this model is not local: nothing was sent.' },
});

export class LocalAiError extends Error {
  /** @param {keyof typeof KINDS} code @param {string} [detail] never the text that was sent, nor an address */
  constructor(code, detail = '') {
    super(detail ? `${KINDS[code].message} ${detail}` : KINDS[code].message);
    this.code = code;
    this.statusCode = KINDS[code].statusCode;
    this.postpone = KINDS[code].postpone;
  }
}
