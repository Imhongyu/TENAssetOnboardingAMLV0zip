/**
 * Task #58 tests — RFC 4226/6238 TOTP implementation.
 * Verifies the fresh, from-scratch implementation against the six official
 * RFC 6238 Appendix B test vectors (SHA1 flavor, 8-digit, 30s step, T0=0),
 * plus base32 round-tripping and input-validation fail-closed behavior.
 */
import { base32Decode, base32Encode, hotp, totp } from "./r2-live-totp";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};
function throwsSync(action: () => unknown, message: string): void {
  try {
    action();
  } catch {
    checks += 1;
    return;
  }
  throw new Error(message);
}

// RFC 6238 Appendix B: shared secret "12345678901234567890" (ASCII, SHA1 flavor).
const RFC6238_SHA1_SECRET_BASE32 = base32Encode(Buffer.from("12345678901234567890", "ascii"));

// [unixSeconds, expected 8-digit code] from RFC 6238 Appendix B (SHA1 rows only).
const RFC6238_VECTORS: readonly [number, string][] = [
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"],
];

for (const [unixSeconds, expectedCode] of RFC6238_VECTORS) {
  const actual = totp(RFC6238_SHA1_SECRET_BASE32, unixSeconds, { digits: 8 });
  expect(actual === expectedCode, `RFC 6238 vector at t=${unixSeconds} expected ${expectedCode}, got ${actual}`);
}

// base32 round trip, case-insensitivity, and padding tolerance.
const roundTripSource = Buffer.from("R2 Task58 TOTP round trip", "utf8");
expect(base32Decode(base32Encode(roundTripSource)).equals(roundTripSource), "base32 round trip must reproduce the original bytes");
expect(base32Decode("mfrgg===").equals(base32Decode("MFRGG")), "base32 decode must be case-insensitive and padding-tolerant");

// Fail-closed input validation.
throwsSync(() => base32Decode(""), "base32Decode must reject an empty secret");
throwsSync(() => base32Decode("not-valid-base32!!"), "base32Decode must reject invalid characters");
throwsSync(() => hotp(Buffer.from("k"), BigInt(0), 5), "hotp must reject fewer than 6 digits");
throwsSync(() => hotp(Buffer.from("k"), BigInt(0), 9), "hotp must reject more than 8 digits");
throwsSync(() => hotp(Buffer.alloc(0), BigInt(0), 6), "hotp must reject an empty key");
throwsSync(() => totp(RFC6238_SHA1_SECRET_BASE32, -1), "totp must reject a negative timestamp");
throwsSync(() => totp(RFC6238_SHA1_SECRET_BASE32, Number.NaN), "totp must reject a NaN timestamp");

console.log(`r2-live-totp.test.ts: ${checks} checks passed`);
