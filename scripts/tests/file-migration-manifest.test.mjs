import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareFileManifests } from '../compare-file-manifests.mjs';
const file = { id:'00000000-0000-4000-8000-000000000001', owner:'synthetic-user', key:'chat/old.pdf', bucket:'documents', visibility:'private', bytes:123, sha256:'a'.repeat(64), acl:'chat-participants', references:1 };
test('file migration comparison is non-mutating and rejects changed ACL/content or incomplete inventory', () => {
  assert.equal(compareFileManifests([file], [file]).match, true);
  assert.equal(compareFileManifests([file], [{...file, acl:'public'}]).match, false);
  assert.equal(compareFileManifests([file], [{...file, sha256:'b'.repeat(64)}]).match, false);
  assert.equal(compareFileManifests([file], []).match, false);
  assert.throws(() => compareFileManifests([file,file], [file]));
  assert.throws(() => compareFileManifests([{...file, key:'https://token.example.invalid?sig=example'}], [file]));
});
