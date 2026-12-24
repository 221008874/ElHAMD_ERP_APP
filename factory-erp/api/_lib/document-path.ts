/**
 * Canonical document path in the GitHub store.
 *
 * upload.ts writes files to
 *   `<module>/<referenceType>/<referenceId>/<timestamp>-<name>`
 * where each component is regex-constrained, and download/delete receive that
 * exact path back from the client. Any path outside this namespace (repo
 * infrastructure files, other modules' documents, etc.) is rejected, so a
 * documents:read / documents:write user can only ever reach files that this
 * app uploaded itself.
 */

const MODULE = '[a-z_-]{1,50}';
const REF_TYPE = '[a-z_-]{1,50}';
const REF_ID = '[a-zA-Z0-9_-]{1,128}';
const STAMP = '[0-9]{1,20}';
const NAME = '[a-zA-Z0-9._-]{1,200}';
const SAFE_DOC_PATH_REGEX = new RegExp(`^${MODULE}/${REF_TYPE}/${REF_ID}/${STAMP}-${NAME}$`);

export function isValidDocumentPath(path: string): boolean {
  return path.length <= 500 && SAFE_DOC_PATH_REGEX.test(path) && !path.includes('..');
}

export interface ParsedDocumentPath {
  module: string;
  referenceType: string;
  referenceId: string;
}

export function parseDocumentPath(path: string): ParsedDocumentPath | null {
  if (!isValidDocumentPath(path)) return null;

  const segments = path.split('/');
  if (segments.length !== 4) return null;

  return {
    module: segments[0] as string,
    referenceType: segments[1] as string,
    referenceId: segments[2] as string,
  };
}