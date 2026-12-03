import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { artifactDigest, deterministicSerialize } from '../src/production-contracts.js';

describe('deterministic serialization of retained bytes', () => {
  it('preserves the historical numeric-key JSON and digest for nested byte arrays', () => {
    const bytes = Uint8Array.from([255, 0, 5, 10, 11, 12, 13, 14, 15, 16, 17, 254]);
    const snapshot = { source: { retrieval: 'synthetic', body: bytes }, revision: 2 };
    const legacy = JSON.stringify({
      revision: 2,
      source: { body: Object.fromEntries(bytes.entries()), retrieval: 'synthetic' },
    });
    expect(deterministicSerialize(snapshot)).toBe(legacy);
    expect(artifactDigest(snapshot)).toBe(
      'sha256:' + createHash('sha256').update(legacy).digest('hex'),
    );
  });

  it('retains the existing ordering for decorated arrays and Buffer values', () => {
    const decorated = Object.assign(Uint8Array.from([1, 2]), { z: 7, a: 8 });
    expect(deterministicSerialize(decorated)).toBe('{"0":1,"1":2,"a":8,"z":7}');
    expect(deterministicSerialize(Buffer.from([1, 2]))).toBe('{"0":1,"1":2}');
  });

  it('keeps the byte snapshot independent of later sibling reads', () => {
    const bytes = Uint8Array.from([3]);
    const record = {
      body: bytes,
      next: {
        get status() {
          bytes[0] = 9;
          return 'captured';
        },
      },
    };
    expect(deterministicSerialize(record)).toBe('{"body":{"0":3},"next":{"status":"captured"}}');
  });
});
