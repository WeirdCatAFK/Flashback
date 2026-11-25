/** A proxy that compresses can weaken or drop the ETag header, so the API repeats the version in its own header. */
export const ETAG_HEADER = 'X-Flashback-ETag';

export function readEtag(headers) {
  const raw = headers.get(ETAG_HEADER) ?? headers.get('ETag');
  return raw ? raw.replace(/^W\//, '').replace(/^"|"$/g, '') : null;
}
