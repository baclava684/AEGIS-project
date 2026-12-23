// @ts-check
import net from 'node:net';

/**
 * DNS rebinding: a web page of another site points its own name to this machine, then reads AEGIS as if it were its own server.
 * The browser still sends that name in `Host`, so only the names of this installation are answered.
 * An IP address is always accepted: the attack needs a name, and Docker or a local network are often opened by address.
 */
const HEADER = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::\d{1,5})?$/;
/** @param {string} name */
const bare = (name) => name.replace(/^\[|\]$/g, '').replace(/\.$/, '');

/**
 * Name declared by the operator: `nas.local`, `nas.local:3000` or a full URL. Null if it cannot be a host name.
 * @param {string} entry
 */
export function hostEntry(entry) {
  try {
    const { hostname } = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(entry) ? entry : `http://${entry}`);
    return HEADER.test(hostname) ? bare(hostname) : null;
  } catch { return null; }
}

/**
 * Names of this installation: loopback, SITE_URL, HOST and ALLOWED_HOSTS.
 * @param {{ siteUrl?: string, host?: string, allowedHosts?: string[] }} [config]
 * @returns {Set<string>}
 */
export function allowedHosts({ siteUrl, host, allowedHosts: extra = [] } = {}) {
  return new Set(['localhost', ...[siteUrl, host, ...extra].flatMap((entry) => hostEntry(String(entry || '').trim()) || [])]);
}

/**
 * Name in a `Host` header, null if it is malformed.
 * @param {string} header
 */
export function hostName(header) {
  const match = HEADER.exec(String(header).trim().toLowerCase());
  return match ? bare(match[1]) : null;
}

/**
 * @param {string | undefined} header
 * @param {Set<string>} names
 */
export function isAllowedHost(header, names) {
  if (header === undefined) return true; // HTTP/1.0 health check of a proxy; a browser always sends it
  const name = hostName(header);
  return name !== null && (net.isIP(name) > 0 || names.has(name));
}
