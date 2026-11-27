// Envelope encryption.
//   master key (file on host) ──wraps──▶ per-app data key (stored wrapped in apps.data_key)
//   data key ──encrypts──▶ each secret value (AES-256-GCM)
// Every ciphertext is bound to where it belongs through AAD, so a value copied to a
// different app/env/key row fails to decrypt instead of silently leaking.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";

function seal(key: Buffer, plaintext: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plaintext), c.final()]);
  return [VERSION, iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}

function open(key: Buffer, sealed: string, aad: string): Buffer {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== VERSION || !iv || !tag || body === undefined) throw new Error("bad ciphertext format");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]);
}

export function newDataKey(master: Buffer, appId: string): string {
  return seal(master, randomBytes(32), `datakey:${appId}`);
}

export function unwrapDataKey(master: Buffer, wrapped: string, appId: string): Buffer {
  return open(master, wrapped, `datakey:${appId}`);
}

const valueAad = (appId: string, env: string, key: string) => `secret:${appId}:${env}:${key}`;

export function encryptValue(dataKey: Buffer, appId: string, env: string, key: string, value: string): string {
  return seal(dataKey, Buffer.from(value, "utf8"), valueAad(appId, env, key));
}

export function decryptValue(dataKey: Buffer, appId: string, env: string, key: string, sealed: string): string {
  return open(dataKey, sealed, valueAad(appId, env, key)).toString("utf8");
}
