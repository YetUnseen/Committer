// AES-256-GCM encryption for server-side GitHub OAuth token storage

function getEnv(key: string): string | undefined {
  const g = globalThis as unknown as { Deno?: { env: { get: (k: string) => string | undefined } } };
  return g.Deno?.env.get(key);
}

async function deriveAesKey(): Promise<CryptoKey> {
  const rawSecret = getEnv('GITHUB_TOKEN_ENCRYPTION_KEY');
  if (!rawSecret) {
    throw new Error('GITHUB_TOKEN_ENCRYPTION_KEY secret is not configured.');
  }

  let keyBytes: Uint8Array<ArrayBuffer>;
  if (/^[0-9a-fA-F]{64}$/.test(rawSecret)) {
    keyBytes = new Uint8Array(new ArrayBuffer(32));
    for (let i = 0; i < 32; i++) {
      keyBytes[i] = parseInt(rawSecret.slice(i * 2, i * 2 + 2), 16);
    }
  } else {
    const encoded = new TextEncoder().encode(rawSecret);
    const hash = await crypto.subtle.digest('SHA-256', encoded);
    keyBytes = new Uint8Array(hash);
  }

  return crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function fromBase64(str: string): Uint8Array<ArrayBuffer> {
  const bin = atob(str);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function encryptToken(plaintext: string): Promise<string> {
  const key = await deriveAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const encoded = new TextEncoder().encode(plaintext);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return `${toBase64(iv)}.${toBase64(new Uint8Array(cipher))}`;
}

export async function decryptToken(payload: string): Promise<string> {
  const [ivPart, cipherPart] = payload.split('.');
  if (!ivPart || !cipherPart) throw new Error('Invalid encrypted token format');
  const key = await deriveAesKey();
  const iv = fromBase64(ivPart);
  const cipher = fromBase64(cipherPart);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return new TextDecoder().decode(plain);
}
