import { describe, it, expect } from 'vitest';
import { isValidDocumentPath, parseDocumentPath } from '../../../api/_lib/document-path.js';

describe('api/_lib/document-path', () => {
  describe('isValidDocumentPath', () => {
    it('accepts the namespace the uploader writes', () => {
      expect(isValidDocumentPath('quality/general/inspection-1/1700000000000-report.pdf')).toBe(true);
      expect(isValidDocumentPath('master-data/product/prd-1/1700000000000-spec.txt')).toBe(true);
      expect(isValidDocumentPath('general/general/general/1700000000000-1.png')).toBe(true);
    });

    it('rejects a traversal out of the namespace', () => {
      expect(isValidDocumentPath('../secrets/ENV/x.txt')).toBe(false);
      expect(isValidDocumentPath('general/general/../general/1700000000000-x.txt')).toBe(false);
      expect(isValidDocumentPath('general/general/prd-1/..%2F..%2Fsecrets')).toBe(false);
    });

    it('rejects a repository infrastructure file or an absolute path', () => {
      expect(isValidDocumentPath('.github/workflows/deploy.yml/1700000000000-x')).toBe(false);
      expect(isValidDocumentPath('README.md')).toBe(false);
      expect(isValidDocumentPath('/general/general/prd-1/1700000000000-x.txt')).toBe(false);
    });

    it('rejects a path with the wrong number of segments', () => {
      expect(isValidDocumentPath('general/general/prd-1')).toBe(false);
      expect(isValidDocumentPath('general/general/prd-1/1700000000000-x/extra')).toBe(false);
      expect(isValidDocumentPath('')).toBe(false);
    });

    it('rejects a segment outside the allowed character set', () => {
      expect(isValidDocumentPath('GEN/general/prd-1/1700000000000-x.txt')).toBe(false);
      expect(isValidDocumentPath('general/general/prd 1/1700000000000-x.txt')).toBe(false);
      expect(isValidDocumentPath('general/general/prd-1/notatimestamp-x.txt')).toBe(false);
      expect(isValidDocumentPath('general/general/prd-1/1700000000000-x.txt?raw=1')).toBe(false);
    });

    it('rejects a path longer than the addressable maximum', () => {
      expect(isValidDocumentPath(`general/general/prd-1/1700000000000-${'n'.repeat(480)}`)).toBe(false);
    });
  });

  describe('parseDocumentPath', () => {
    it('returns the addressable segments of a stored path', () => {
      expect(parseDocumentPath('sales/order/so-42/1700000000000-quote.pdf')).toEqual({
        module: 'sales',
        referenceType: 'order',
        referenceId: 'so-42',
      });
    });

    it('refuses anything outside the namespace, so no segment is ever trusted', () => {
      expect(parseDocumentPath('../../etc/passwd')).toBeNull();
      expect(parseDocumentPath('README.md')).toBeNull();
      expect(parseDocumentPath('quality/general')).toBeNull();
    });
  });
});
