import { readFileSync, lstatSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Read-only evidence checker. Locator/physical bucket may change; record ID,
// logical key/bucket, owner, visibility, measured hash, ACL and refs must not.
export function compareFileManifests(source, destination) {
  function index(rows) {
    if (!Array.isArray(rows) || rows.length > 250000) throw new Error('MANIFEST_INVALID');
    const files = new Map();
    for (const r of rows) {
      if (!r || typeof r.id !== 'string' || !/^[a-f0-9-]{36}$/.test(r.id) || files.has(r.id) ||
          typeof r.owner !== 'string' || !r.owner || r.owner.length > 255 || typeof r.key !== 'string' || r.key.length > 1024 ||
          !r.key.split('/').every(part => /^[a-z0-9_.-]+$/i.test(part) && !['.','..'].includes(part)) ||
          !['avatars','portfolios','attachments','documents'].includes(r.bucket) || !['public','private'].includes(r.visibility) ||
          !Number.isSafeInteger(r.bytes) || r.bytes < 1 || !/^[a-f0-9]{64}$/.test(r.sha256) || typeof r.acl !== 'string' ||
          !/^[a-z0-9:_-]{1,128}$/.test(r.acl) || !Number.isSafeInteger(r.references) || r.references < 0) throw new Error('MANIFEST_INVALID');
      files.set(r.id, r);
    }
    return files;
  }
  const before = index(source), after = index(destination);
  let missing = 0, mismatches = 0, extra = 0, beforeBytes = 0, afterBytes = 0;
  for (const [id, row] of before) {
    beforeBytes += row.bytes;
    const other = after.get(id);
    if (!other) { missing++; continue; }
    if (['owner','key','bucket','visibility','bytes','sha256','acl','references'].some((k) => row[k] !== other[k])) mismatches++;
  }
  for (const [id, row] of after) { afterBytes += row.bytes; if (!before.has(id)) extra++; }
  if (!Number.isSafeInteger(beforeBytes) || !Number.isSafeInteger(afterBytes)) throw new Error('MANIFEST_INVALID');
  return { match: before.size > 0 && missing === 0 && mismatches === 0 && extra === 0, sourceCount: before.size, destinationCount: after.size, beforeBytes, afterBytes, missing, mismatches, extra };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const files = process.argv.slice(2);
    if (files.length !== 2) throw new Error('USAGE');
    const out = compareFileManifests(...files.map(path => {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.size > 128 * 1024 * 1024) throw new Error('MANIFEST_INVALID');
      return JSON.parse(readFileSync(path, 'utf8'));
    }));
    console.log(JSON.stringify(out));
    if (!out.match) process.exitCode = 1;
  } catch { console.error('FILE_MANIFEST_UNAVAILABLE_OR_INVALID'); process.exitCode = 2; }
}
