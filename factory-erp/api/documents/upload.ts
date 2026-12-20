import type { IncomingMessage, ServerResponse } from 'node:http';
import { requireAllPermissions, requirePermission, type AuthResult } from '../_lib/auth.js';
import { resolveDocumentAccess, type DocumentAccess } from '../_lib/document-access.js';
import { BodyTooLargeError, readBody, respond } from '../_lib/http.js';
import { consumeRateLimit } from '../_lib/rateLimit.js';

interface UploadBody {
  fileName: string;
  mimeType: string;
  content: string;
  module: string;
  referenceType: string;
  referenceId: string;
}

// Vercel Hobby caps request bodies at ~4.5 MB. Base64 inflates payloads by
// ~37%, so a 3 MB file arrives as ~4.1 MB — just under the platform ceiling.
// (On Pro, raise this back toward 10.)
const MAX_FILE_SIZE_MB = 3;
const MAX_BASE64_LENGTH = MAX_FILE_SIZE_MB * 1024 * 1024 * 1.37;
/** Base64 payload plus the handful of short fields that travel with it. */
const MAX_BODY_BYTES = Math.ceil(MAX_BASE64_LENGTH) + 64 * 1024;

// Uploads are expensive (a GitHub write each); one caller cannot drive them
// unbounded. Same best-effort, per-instance limiter as the export endpoints.
const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;

interface AllowedMimeType {
  mimeType: string;
  magic: readonly number[][];
  text?: boolean;
}

const ALLOWED_MIME_TYPES: readonly AllowedMimeType[] = [
  { mimeType: 'image/jpeg', magic: [[0xff, 0xd8, 0xff]] },
  { mimeType: 'image/png', magic: [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]] },
  { mimeType: 'image/gif', magic: [[0x47, 0x49, 0x46, 0x38]] },
  { mimeType: 'image/webp', magic: [[0x52, 0x49, 0x46, 0x46]] },
  { mimeType: 'application/pdf', magic: [[0x25, 0x50, 0x44, 0x46]] },
  { mimeType: 'application/msword', magic: [[0xd0, 0xcf, 0x11, 0xe0]] },
  {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    magic: [[0x50, 0x4b, 0x03, 0x04]],
  },
  { mimeType: 'application/vnd.ms-excel', magic: [[0xd0, 0xcf, 0x11, 0xe0]] },
  {
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    magic: [[0x50, 0x4b, 0x03, 0x04]],
  },
  { mimeType: 'text/plain', magic: [], text: true },
  { mimeType: 'text/csv', magic: [], text: true },
  { mimeType: 'application/zip', magic: [[0x50, 0x4b, 0x03, 0x04], [0x50, 0x4b, 0x05, 0x06], [0x50, 0x4b, 0x07, 0x08]] },
];

const ALLOWED_MIME_TYPE_NAMES = new Set(ALLOWED_MIME_TYPES.map((entry) => entry.mimeType));

const SNIFF_WINDOW_BYTES = 512;
const TEXT_SNIFF_LIMIT = 0x10000;
const MAX_INLINE_SNIFF_BYTES = 4096;

function findAllowedMimeType(mimeType: string): AllowedMimeType | undefined {
  return ALLOWED_MIME_TYPES.find((entry) => entry.mimeType === mimeType);
}

function matchesMagic(bytes: Buffer, entry: AllowedMimeType): boolean {
  if (entry.magic.length === 0) return true;
  return entry.magic.some((signature) => {
    if (bytes.length < signature.length) return false;
    return signature.every((byte, index) => bytes[index] === byte);
  });
}

function looksLikeText(bytes: Buffer): boolean {
  const end = Math.min(bytes.length, TEXT_SNIFF_LIMIT);
  if (end === 0) return false;
  let suspicious = 0;
  for (let i = 0; i < end; i += 1) {
    const byte = bytes[i] as number;
    if (byte === 0) return false;
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) suspicious += 1;
  }
  return suspicious / end < 0.05;
}

function sniffDecodedContent(content: string): Buffer | null {
  const trimmed = content.trim();
  if (trimmed.length === 0) return null;
  try {
    return Buffer.from(trimmed, 'base64');
  } catch {
    return null;
  }
}

function sniffPrefix(bytes: Buffer): string {
  return bytes.subarray(0, SNIFF_WINDOW_BYTES).toString('latin1').toLowerCase();
}

const SCRIPTY_SNIFF_MARKERS = ['<script', '<html', '<svg', '<?php', '<!doctype html', '<iframe'];

function sniffRejectsContent(entry: AllowedMimeType, bytes: Buffer): boolean {
  if (entry.text) {
    return !looksLikeText(bytes);
  }
  if (!matchesMagic(bytes, entry)) return true;
  if (entry.mimeType === 'application/pdf') return false;
  const prefix = sniffPrefix(bytes);
  if (!SCRIPTY_SNIFF_MARKERS.some((marker) => prefix.startsWith(marker))) return false;
  return !(
    entry.mimeType === 'application/zip'
    || entry.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    || entry.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
}

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_MODULE_REGEX = /^[a-z_-]{1,50}$/;
const SAFE_REF_TYPE_REGEX = /^[a-z_-]{1,50}$/;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  let auth: AuthResult;
  try {
    auth = await requirePermission(req, 'documents:write');
  } catch (err: unknown) {
    const status = err instanceof Error && err.message.startsWith('Forbidden') ? 403 : 401;
    respond(res, status, { error: 'Unauthorized' });
    return;
  }

  const limit = consumeRateLimit(`documents:upload:${auth.uid}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    respond(res, 429, { error: 'Too many uploads. Try again shortly.' });
    return;
  }

  const token = process.env.GITHUB_TOKEN;
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;

  if (!token || !owner || !repo) {
    respond(res, 500, { error: 'Server configuration error' });
    return;
  }

  // Bounded read: the body is a base64 file plus a few short fields, so
  // anything past MAX_BODY_BYTES is refused while it is still being buffered
  // instead of being read into memory first.
  let raw: string;
  try {
    raw = await readBody(req, MAX_BODY_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLargeError) {
      respond(res, 413, { error: `File too large. Max ${MAX_FILE_SIZE_MB}MB` });
      return;
    }
    respond(res, 400, { error: 'Could not read request body' });
    return;
  }

  let body: UploadBody;
  try {
    body = JSON.parse(raw);
  } catch {
    respond(res, 400, { error: 'Invalid JSON body' });
    return;
  }

  const { fileName, mimeType, content, module, referenceType, referenceId } = body;

  if (!fileName || !mimeType || !content || !module || !referenceType || !referenceId) {
    respond(res, 400, { error: 'Missing required fields' });
    return;
  }

  if (!ALLOWED_MIME_TYPE_NAMES.has(mimeType)) {
    respond(res, 400, { error: 'File type not allowed' });
    return;
  }

  if (content.length > MAX_BASE64_LENGTH) {
    respond(res, 400, { error: `File too large. Max ${MAX_FILE_SIZE_MB}MB` });
    return;
  }

  const allowedEntry = findAllowedMimeType(mimeType);
  if (!allowedEntry) {
    respond(res, 400, { error: 'File type not allowed' });
    return;
  }

  const decoded = sniffDecodedContent(content);
  if (!decoded || decoded.length === 0) {
    respond(res, 400, { error: 'File content could not be decoded' });
    return;
  }

  if (sniffRejectsContent(allowedEntry, decoded)) {
    respond(res, 400, { error: `File content does not match the declared type (${mimeType})` });
    return;
  }

  if (decoded.length > MAX_INLINE_SNIFF_BYTES && looksLikeText(decoded)) {
    respond(res, 400, { error: `File content does not match the declared type (${mimeType})` });
    return;
  }

  if (!SAFE_ID_REGEX.test(referenceId)) {
    respond(res, 400, { error: 'Invalid reference ID' });
    return;
  }

  if (!SAFE_MODULE_REGEX.test(module)) {
    respond(res, 400, { error: 'Invalid module name' });
    return;
  }

  if (!SAFE_REF_TYPE_REGEX.test(referenceType)) {
    respond(res, 400, { error: 'Invalid reference type' });
    return;
  }

  let access: DocumentAccess;
  try {
    const { getFirestore } = await import('firebase-admin/firestore');
    access = await resolveDocumentAccess(getFirestore(), module, referenceType, referenceId);
  } catch (err: unknown) {
    console.error('Document reference lookup failed', {
      module,
      referenceType,
      referenceId,
      message: err instanceof Error ? err.message : 'Unknown error',
    });
    respond(res, 500, { error: 'Failed to verify document access' });
    return;
  }

  if (access.linkedRecord && !access.recordExists) {
    respond(res, 404, { error: 'Referenced record not found', referenceType, referenceId });
    return;
  }

  if (access.permissions.length > 0) {
    try {
      await requireAllPermissions(req, access.permissions);
    } catch (err: unknown) {
      const status = err instanceof Error && err.message.startsWith('Forbidden') ? 403 : 401;
      respond(res, status, { error: 'Forbidden: read access to the attached record is required', required: access.permissions });
      return;
    }
  }

  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200);
  const repositoryPath = `${module}/${referenceType}/${referenceId}/${Date.now()}-${safeName}`;

  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${repositoryPath}`;

  const githubResponse = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github.v3+json',
    },
    body: JSON.stringify({
      message: `Upload ${safeName} to ${module}/${referenceType}`,
      content,
      branch: 'main',
    }),
  });

  if (!githubResponse.ok) {
    // Pass through the upstream status + request id so rate-limit (403/429)
    // vs auth (401) vs repo problems (404/422) are distinguishable in logs.
    console.error('GitHub upload failed', {
      status: githubResponse.status,
      requestId: githubResponse.headers.get('x-github-request-id'),
    });
    respond(res, 502, { error: 'File upload failed', upstreamStatus: githubResponse.status });
    return;
  }

  await githubResponse.json();

  respond(res, 201, {
    repositoryPath,
  });
}
