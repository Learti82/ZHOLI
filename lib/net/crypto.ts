/**
 * End-to-end encryption for private messages (hands, actions) over public relays.
 * Each device has an ECDH P-256 key pair; host and player derive a shared AES-GCM key.
 * Anyone listening on the relay sees only ciphertext, and nobody can act for another
 * player because actions must be encrypted with that player's key (AES-GCM is authenticated).
 */
const subtle = () => globalThis.crypto.subtle;

export interface StoredKeys {
  priv: JsonWebKey;
  pub: string;
}

function toB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function generateKeys(): Promise<StoredKeys> {
  const pair = await subtle().generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]);
  const priv = await subtle().exportKey("jwk", pair.privateKey);
  const pub = toB64(await subtle().exportKey("raw", pair.publicKey));
  return { priv, pub };
}

export async function importPrivate(keys: StoredKeys): Promise<CryptoKey> {
  return subtle().importKey("jwk", keys.priv, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
}

export async function deriveShared(priv: CryptoKey, peerPub: string): Promise<CryptoKey> {
  const pub = await subtle().importKey("raw", fromB64(peerPub), { name: "ECDH", namedCurve: "P-256" }, false, []);
  return subtle().deriveKey({ name: "ECDH", public: pub }, priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export interface Sealed {
  iv: string;
  ct: string;
}

export async function seal(key: CryptoKey, value: unknown): Promise<Sealed> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(value));
  const ct = await subtle().encrypt({ name: "AES-GCM", iv }, key, data);
  return { iv: toB64(iv), ct: toB64(ct) };
}

/** Returns null if the message was not encrypted with this key (tampered or foreign). */
export async function unseal<T>(key: CryptoKey, box: Sealed): Promise<T | null> {
  try {
    const pt = await subtle().decrypt({ name: "AES-GCM", iv: fromB64(box.iv) }, key, fromB64(box.ct));
    return JSON.parse(new TextDecoder().decode(pt)) as T;
  } catch {
    return null;
  }
}

export function randomId(len = 12): string {
  const A = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => A[b % A.length]).join("");
}
