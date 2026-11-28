// End-to-end encryption for signing envelopes (AES-256-GCM, WebCrypto).
// Keys travel only in the "#..." fragment of links, which browsers never send
// to the server.

export const b64url = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
export const fromB64url = (s: string) =>
  Uint8Array.from(
    atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)),
    (c) => c.charCodeAt(0),
  );
export const b64 = (b: Uint8Array) =>
  b64url(b).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64url(b).length + 3) % 4);

export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
export const randomToken = () => b64url(randomBytes(24));
export const newKey = () => b64url(randomBytes(32));

export async function sha256hex(data: Uint8Array | string) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(h, (x) => x.toString(16).padStart(2, "0")).join("");
}

const aes = (k: string, usage: KeyUsage) =>
  crypto.subtle.importKey("raw", fromB64url(k) as BufferSource, "AES-GCM", false, [usage]);

export async function encrypt(k: string, data: Uint8Array) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      await aes(k, "encrypt"),
      data as BufferSource,
    ),
  );
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}
export async function decrypt(k: string, blob: Uint8Array) {
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: blob.subarray(0, 12) as BufferSource },
        await aes(k, "decrypt"),
        blob.subarray(12) as BufferSource,
      ),
    );
  } catch {
    throw new Error("This link can't open the document. Check that you copied the whole link.");
  }
}
export const encryptJSON = (k: string, v: unknown) =>
  encrypt(k, new TextEncoder().encode(JSON.stringify(v)));
export const decryptJSON = async <T>(k: string, blob: Uint8Array) =>
  JSON.parse(new TextDecoder().decode(await decrypt(k, blob))) as T;

/**
 * Encrypt for the server's mail key, so a forwarding signer can't read it.
 * Hybrid: a fresh AES-256-GCM key encrypts the data; RSA-OAEP wraps that key.
 */
export async function sealForMail(spki: string, value: unknown) {
  const pub = await crypto.subtle.importKey(
    "spki",
    Uint8Array.from(atob(spki), (ch) => ch.charCodeAt(0)) as BufferSource,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"],
  );
  const raw = randomBytes(32);
  const key = await crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, [
    "encrypt",
  ]);
  const iv = randomBytes(12);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      new TextEncoder().encode(JSON.stringify(value)) as BufferSource,
    ),
  );
  const body = new Uint8Array(12 + ct.length);
  body.set(iv);
  body.set(ct, 12);
  const wrapped = new Uint8Array(
    await crypto.subtle.encrypt({ name: "RSA-OAEP" }, pub, raw as BufferSource),
  );
  return `${b64(wrapped)}.${b64(body)}`;
}

/** "#k=...&t=...&o=..." -> values */
export function readFragment(hash = location.hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  return { k: p.get("k") ?? "", t: p.get("t") ?? "", o: p.get("o") ?? "" };
}
