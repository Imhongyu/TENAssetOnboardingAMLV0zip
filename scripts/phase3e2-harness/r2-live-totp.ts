/**
 * Task #58 — RFC 6238 TOTP implementation for the R2 live MFA transport.
 *
 * This is a fresh, from-scratch RFC 4226 (HOTP) / RFC 6238 (TOTP)
 * implementation. It deliberately does not import provisioning-design.ts's
 * `totpCode`/`base32Decode` (Task #57 flagged those as reusable only as an
 * *implementation pattern*, bound to the older PersonaKey/FixtureManifest
 * system and the generic SUPABASE_* env vars -- not directly importable into
 * the R2-only live transport).
 *
 * Pure, side-effect-free functions only: no clock reads by default (callers
 * pass an explicit Unix-seconds timestamp), no I/O, no environment reads.
 */
import { createHmac } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Decodes an RFC 4648 base32 string (case-insensitive, padding optional). */
export function base32Decode(input: string): Buffer {
  const clean = input.trim().toUpperCase().replace(/=+$/, "");
  if (clean.length === 0) throw new Error("R2 TOTP base32 secret is empty.");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error(`R2 TOTP base32 secret contains an invalid character: ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Encodes bytes as an RFC 4648 base32 string without padding. Used only by tests to build fixtures. */
export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/** RFC 4226 HOTP over HMAC-SHA1 with dynamic truncation. */
export function hotp(key: Buffer, counter: bigint, digits: number): string {
  if (digits < 6 || digits > 8) throw new Error("R2 TOTP digit count must be between 6 and 8.");
  if (key.length === 0) throw new Error("R2 TOTP key is empty.");
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(counter);
  const hmac = createHmac("sha1", key).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binCode % 10 ** digits).padStart(digits, "0");
}

export interface TotpOptions {
  readonly step?: number;
  readonly digits?: number;
  readonly t0?: number;
}

/**
 * RFC 6238 TOTP. `unixSeconds` must be supplied explicitly by the caller --
 * this module never reads the system clock, keeping it fully deterministic
 * for tests and auditable at every call site.
 */
export function totp(base32Secret: string, unixSeconds: number, options: TotpOptions = {}): string {
  const step = options.step ?? 30;
  const digits = options.digits ?? 6;
  const t0 = options.t0 ?? 0;
  if (!Number.isFinite(unixSeconds) || unixSeconds < 0) {
    throw new Error("R2 TOTP requires a non-negative Unix-seconds timestamp.");
  }
  const counter = BigInt(Math.floor((unixSeconds - t0) / step));
  return hotp(base32Decode(base32Secret), counter, digits);
}
