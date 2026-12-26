import { describe, expect, it } from 'vitest';
import { computeFileFingerprint, sha256Hex } from '../submissionFileHash';

const abc = new TextEncoder().encode('abc');
const abcFile = { arrayBuffer: async () => abc.buffer };
const abcSha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

describe('submissionFileHash', () => {
  it('computes standard SHA-256 hex', () => {
    expect(sha256Hex(abc)).toBe(abcSha256);
  });

  it('uses Web Crypto when the secure-context API is available', async () => {
    await expect(computeFileFingerprint(abcFile, globalThis.crypto)).resolves.toBe(abcSha256);
  });

  it('falls back to pure JS hashing when crypto.subtle is unavailable', async () => {
    await expect(computeFileFingerprint(abcFile, {})).resolves.toBe(abcSha256);
    await expect(computeFileFingerprint(abcFile, undefined)).resolves.toBe(abcSha256);
  });
});
