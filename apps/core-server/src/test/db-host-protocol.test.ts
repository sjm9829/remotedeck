// DB migration: a pre-desktop hosts table (no protocol/options columns) gains
// them in place, and existing rows read back as 'ssh' / {}.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, runMigrations, SqliteStore } from '@remotedeck/core';

const MK = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('hosts protocol/options migration', () => {
  it('adds protocol/options to a legacy hosts table and maps existing rows to ssh/{}', () => {
    const legacy = openDatabase(':memory:');
    try {
      legacy.exec(`
        CREATE TABLE credentials (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,
          secret_encrypted BLOB, key_path TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE hosts (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, hostname TEXT NOT NULL, port INTEGER NOT NULL,
          user TEXT NOT NULL, host_key_fingerprint TEXT, host_key_trusted INTEGER NOT NULL,
          credential_id TEXT REFERENCES credentials(id), tags TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        INSERT INTO hosts VALUES ('h-legacy', 'legacy', '10.0.0.5', 22, 'operator', NULL, 0, NULL, '[]', '2026-01-01', '2026-01-01');
      `);

      runMigrations(legacy);

      const columns = (legacy.pragma('table_info(hosts)') as Array<{ name: string; notnull: number }>)
        .filter((c) => c.name === 'protocol' || c.name === 'options');
      assert.deepEqual(columns.map((c) => c.name).sort(), ['options', 'protocol']);
      for (const column of columns) {
        assert.equal(column.notnull, 1, `${column.name} must be NOT NULL`);
      }

      const store = new SqliteStore(legacy, MK);
      const host = store.getHost('h-legacy');
      assert.ok(host);
      assert.equal(host!.protocol, 'ssh', 'a legacy row must read back as an ssh host');
      assert.deepEqual(host!.options, {}, 'a legacy row must read back as empty desktop options');
    } finally {
      legacy.close();
    }
  });

  it('persists protocol/options through the store on fresh databases', () => {
    const db = openDatabase(':memory:');
    try {
      runMigrations(db);
      const store = new SqliteStore(db, MK);
      const host = store.createHost({
        name: 'win-box', hostname: '10.0.0.9', port: 3389, username: 'admin',
        protocol: 'rdp', options: { security: 'tls', ignoreCert: true },
        credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false,
      });
      const reread = store.getHost(host.id)!;
      assert.equal(reread.protocol, 'rdp');
      assert.deepEqual(reread.options, { security: 'tls', ignoreCert: true });

      // Corrupt the stored JSON: reads must fall back to {} instead of throwing.
      db.prepare("UPDATE hosts SET options = 'not-json' WHERE id = ?").run(host.id);
      assert.deepEqual(store.getHost(host.id)!.options, {});
    } finally {
      db.close();
    }
  });
});
