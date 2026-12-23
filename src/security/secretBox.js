// @ts-check
import crypto from 'node:crypto';

/**
 * Chiffrement authentifié des secrets fournisseurs (AES-256-GCM).
 *
 * - Clé maîtresse fournie par l'exploitant (`PROVIDER_SECRETS_KEY`) : 32 octets en base64 ou 64 caractères hex.
 *   Aucune clé par défaut : sans clé valide, le stockage de secrets est refusé (jamais de repli en clair).
 * - Deux sous-clés dérivées par HKDF-SHA256 : chiffrement et empreinte, pour que l'empreinte
 *   affichée ne puisse jamais servir à déchiffrer.
 * - Les données associées (AAD) lient un chiffré à son fournisseur et à sa ligne : un chiffré
 *   recopié sur un autre fournisseur ou une autre ligne est rejeté par l'étiquette GCM.
 */

const KEY_BYTES = 32;
const IV_BYTES = 12;

const GCM_TAG_BYTES = 16;

/**
 * @typedef {{ key_version: number, iv: string, ciphertext: string, auth_tag: string }} SealedSecret secret chiffré, tel qu'il est enregistré
 * @typedef {{ providerId: string, credentialId: string }} SecretOwner fournisseur et ligne auxquels le chiffré est lié
 */

export class SecretBoxError extends Error {
  /** @param {string} message @param {string} code */
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/**
 * @param {unknown} raw
 * @returns {Buffer | null}
 */
export function parseMasterKey(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const value = raw.trim();
  /** @type {Buffer | null} */
  let buf = null;
  if (/^[0-9a-fA-F]{64}$/.test(value)) buf = Buffer.from(value, 'hex');
  else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
    const decoded = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    if (decoded.length === KEY_BYTES) buf = decoded;
  }
  if (!buf || buf.length !== KEY_BYTES) return null;
  // Rejet des clés manifestement non aléatoires (octet unique répété, ex. tout à zéro).
  if (buf.every((b) => b === buf[0])) return null;
  return buf;
}

/**
 * Diagnostic sans divulgation : `missing`, `invalid` ou `ok`.
 * @param {unknown} raw
 * @returns {'missing' | 'invalid' | 'ok'}
 */
export function masterKeyStatus(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return 'missing';
  return parseMasterKey(raw) ? 'ok' : 'invalid';
}

// FROZEN context label: every stored provider secret was sealed with keys derived from it. Changing it makes them
// undecryptable. ADR-021 describes the re-encryption needed to replace it.
/** @param {Buffer} master @param {string} label */
function derive(master, label) {
  return Buffer.from(crypto.hkdfSync('sha256', master, Buffer.alloc(0), Buffer.from(`meridien:${label}:v1`), KEY_BYTES));
}

/** @param {string} providerId @param {string} credentialId */
function aadFor(providerId, credentialId) {
  return Buffer.from(`provider=${providerId};credential=${credentialId}`, 'utf8');
}

export class SecretBox {
  /** @param {{ masterKey: unknown, keyVersion?: number }} options */
  constructor({ masterKey, keyVersion = 1 }) {
    const master = parseMasterKey(masterKey);
    if (!master) throw new SecretBoxError('Encryption master key missing or invalid (32 bytes base64 or 64 hex).', 'secrets_key_invalid');
    if (!Number.isInteger(keyVersion) || keyVersion < 1) throw new SecretBoxError('Invalid key version.', 'secrets_key_invalid');
    this.keyVersion = keyVersion;
    // Les sous-clés ne sont pas exposées par l'instance (champs privés).
    this.#encKey = derive(master, 'provider-secret-enc');
    this.#fpKey = derive(master, 'provider-secret-fingerprint');
    master.fill(0);
  }

  #encKey;
  #fpKey;

  /**
   * @param {unknown} plaintext
   * @param {SecretOwner} owner
   * @returns {SealedSecret}
   */
  seal(plaintext, { providerId, credentialId }) {
    if (typeof plaintext !== 'string' || plaintext.length === 0) throw new SecretBoxError('Empty secret.', 'secret_invalid');
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.#encKey, iv, { authTagLength: GCM_TAG_BYTES });
    cipher.setAAD(aadFor(providerId, credentialId));
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return {
      key_version: this.keyVersion,
      iv: iv.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
      auth_tag: cipher.getAuthTag().toString('base64'),
    };
  }

  /**
   * @param {SealedSecret | null | undefined} record
   * @param {SecretOwner} owner
   */
  open(record, { providerId, credentialId }) {
    if (!record || record.key_version !== this.keyVersion) {
      throw new SecretBoxError('Secret encrypted with another key version.', 'secret_key_version');
    }
    try {
      // Étiquette d'authentification de 16 octets exactement : sans authTagLength, Node accepterait une étiquette
      // tronquée (4 à 15 octets), ce qui rendrait une contrefaçon beaucoup moins coûteuse.
      const tag = Buffer.from(String(record.auth_tag ?? ''), 'base64');
      if (tag.length !== GCM_TAG_BYTES) throw new Error('auth_tag_length');
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.#encKey, Buffer.from(record.iv, 'base64'), { authTagLength: GCM_TAG_BYTES });
      decipher.setAAD(aadFor(providerId, credentialId));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(Buffer.from(record.ciphertext, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      // Ne jamais remonter le détail OpenSSL : il n'aide pas l'opérateur et peut aider un attaquant.
      throw new SecretBoxError('Unreadable secret (different master key or altered data).', 'secret_unreadable');
    }
  }

  /**
   * Empreinte courte non réversible, stable pour un même secret et une même clé maîtresse.
   * @param {string} plaintext
   */
  fingerprint(plaintext) {
    return crypto.createHmac('sha256', this.#fpKey).update(String(plaintext), 'utf8').digest('hex').slice(0, 12);
  }
}
