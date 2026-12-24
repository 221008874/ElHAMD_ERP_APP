import { describe, it, expect } from 'vitest';
import { buildVerificationUrl, parseVerificationPayload } from './verificationLink';

const HASH = 'a'.repeat(64);
const EXPORT_ID = 'EXP-20261223-QJT788';

describe('buildVerificationUrl', () => {
  it('encodes the export id and hash as query parameters', () => {
    expect(buildVerificationUrl({ exportId: EXPORT_ID, sha256: HASH }, 'https://erp.example.com')).toBe(
      `https://erp.example.com/verify?export=${EXPORT_ID}&hash=${HASH}`,
    );
  });

  it('omits the export id when absent', () => {
    expect(buildVerificationUrl({ sha256: HASH }, 'https://erp.example.com')).toBe(
      `https://erp.example.com/verify?hash=${HASH}`,
    );
  });

  it('tolerates a trailing slash and lower-cases the hash', () => {
    expect(buildVerificationUrl({ sha256: HASH.toUpperCase() }, 'https://erp.example.com/')).toBe(
      `https://erp.example.com/verify?hash=${HASH}`,
    );
  });

  it('stays relative when no origin is known', () => {
    expect(buildVerificationUrl({ sha256: HASH }, '')).toBe(`/verify?hash=${HASH}`);
  });
});

describe('parseVerificationPayload', () => {
  it('round-trips a built URL', () => {
    const url = buildVerificationUrl({ exportId: EXPORT_ID, sha256: HASH }, 'https://erp.example.com');
    expect(parseVerificationPayload(url)).toEqual({ exportId: EXPORT_ID, sha256: HASH });
  });

  it('reads a relative verification URL', () => {
    expect(parseVerificationPayload(`/verify?export=${EXPORT_ID}&hash=${HASH}`)).toEqual({
      exportId: EXPORT_ID,
      sha256: HASH,
    });
  });

  it('reads the legacy ELHAMD-DOC text payload', () => {
    const legacy = `ELHAMD-DOC&export_id=${EXPORT_ID}&sha256=${HASH}&generated_at=2026-12-23T20:55:28.528Z`;
    expect(parseVerificationPayload(legacy)).toEqual({ exportId: EXPORT_ID, sha256: HASH });
  });

  it('reads the JSON payload used by the print dialogs', () => {
    const json = JSON.stringify({ type: 'factory-erp-document-verification', version: 1, exportId: EXPORT_ID, sha256: HASH });
    expect(parseVerificationPayload(json)).toEqual({ exportId: EXPORT_ID, sha256: HASH });
  });

  it('reads a bare hash copied from the footer, normalising case', () => {
    expect(parseVerificationPayload(`  ${HASH.toUpperCase()}  `)).toEqual({ sha256: HASH });
  });

  it('rejects a hash that is not 64 hex characters', () => {
    expect(parseVerificationPayload('deadbeef')).toBeNull();
    expect(parseVerificationPayload(`z${'a'.repeat(63)}`)).toBeNull();
  });

  it('returns null for unrelated text', () => {
    expect(parseVerificationPayload('')).toBeNull();
    expect(parseVerificationPayload('https://example.com/other?x=1')).toBeNull();
    expect(parseVerificationPayload('{not json')).toBeNull();
  });

  it('keeps a hash even when the export id is not a valid token', () => {
    expect(parseVerificationPayload(`ELHAMD-DOC&export_id=bad id&sha256=${HASH}`)).toEqual({ sha256: HASH });
  });
});
