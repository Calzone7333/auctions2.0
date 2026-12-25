// Connection security for restricted MySQL accounts (config/dbTransport.js). Pure; reads only temp files it writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readDbTransport, transportConfigured, transportOptions } from '../src/config/dbTransport.js';

test('per-pool settings win; the shared DB_* settings are the fallback', () => {
  assert.deepEqual(readDbTransport({ AUTH_DB_SERVER_PUBLIC_KEY: ' a.pem ', DB_SERVER_PUBLIC_KEY: 'b.pem' }, 'AUTH_DB'), { sslCaFile: '', serverPublicKeyFile: 'a.pem' });
  assert.deepEqual(readDbTransport({ DB_SSL_CA: 'ca.pem' }, 'ADMIN_DB'), { sslCaFile: 'ca.pem', serverPublicKeyFile: '' });
  assert.equal(transportConfigured(readDbTransport({}, 'AUTH_DB')), false);
});

test('options pin the key or verify TLS, and never allow fetching the key over the connection', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dbt-'));
  const key = path.join(dir, 'k.pem'); writeFileSync(key, 'PUBLIC KEY');
  const ca = path.join(dir, 'ca.pem'); writeFileSync(ca, 'CA CERT');
  assert.deepEqual(transportOptions({ serverPublicKeyFile: key }), { serverPublicKey: 'PUBLIC KEY', allowPublicKeyRetrieval: false });
  assert.deepEqual(transportOptions({ sslCaFile: ca }), { ssl: { ca: 'CA CERT', rejectUnauthorized: true }, allowPublicKeyRetrieval: false });
  assert.deepEqual(transportOptions({}), { allowPublicKeyRetrieval: false });
  assert.throws(() => transportOptions({ serverPublicKeyFile: path.join(dir, 'missing.pem') }), (e) => e.code === 'DB_TRANSPORT_UNREADABLE' && !/missing\.pem/.test(e.message));
});
