// Host deletion against the real SQLite schema (foreign keys ON).
//
// Deleting a host must remove its session history (audit logs, attachments,
// shell sessions, SSH connections, SFTP rows) before the host row, or the FK
// constraint rejects the delete. Terminal history must not block deletion, but a
// live SSH or SFTP session must.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, runMigrations } from '../db.js';
import { SqliteStore } from '../sqliteStore.js';

const MK = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('host deletion (SqliteStore)', () => {
  let db: ReturnType<typeof openDatabase>;
  let store: SqliteStore;

  before(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    store = new SqliteStore(db, MK);
  });
  after(() => { db.close(); });

  it('does not treat closed history as a live session', () => {
    const host = store.createHost({ name: 'history-only', hostname: '127.0.0.1', port: 22, username: 'u', credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false });
    const session = store.createSession({ hostId: host.id, credentialId: null, state: 'creating', writerId: null });
    assert.equal(store.hostHasLiveSessions(host.id), true, 'creating is live');
    store.updateSession(session.id, { state: 'closed', closedAt: new Date().toISOString() });
    assert.equal(store.hostHasLiveSessions(host.id), false, 'closed history does not block deletion');
  });

  it('removes host, sessions, connections, attachments and audit rows in one transaction', () => {
    const host = store.createHost({ name: 'delete-me', hostname: '127.0.0.1', port: 22, username: 'u', credentialId: null, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false });
    const session = store.createSession({ hostId: host.id, credentialId: null, state: 'active', writerId: 'w1' });
    const now = new Date().toISOString();
    db.prepare('INSERT INTO session_attachments (id, session_id, filename, stored_name, size, mime_type, direction, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run('att-1', session.id, 'a.txt', 'stored-a', 3, 'text/plain', 'upload', now);
    db.prepare('INSERT INTO audit_logs (session_id, event_type, actor_id, data, created_at) VALUES (?,?,?,?,?)')
      .run(session.id, 'session.created', 'tester', '{}', now);

    assert.equal(store.deleteHost(host.id), true);
    assert.equal(store.getHost(host.id), null);
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM shell_sessions WHERE id = ?').get(session.id) as { c: number }).c, 0);
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM ssh_connections WHERE host_id = ?').get(host.id) as { c: number }).c, 0);
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM session_attachments WHERE session_id = ?').get(session.id) as { c: number }).c, 0);
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM audit_logs WHERE session_id = ?').get(session.id) as { c: number }).c, 0);
    assert.equal(store.deleteHost(host.id), false, 'second delete reports no change');
  });

  it('keeps the credential and blocks deletion while an SFTP session is live', () => {
    const cred = store.createCredential({ name: 'shared', type: 'password', secret: 'pw', keyPath: null });
    const host = store.createHost({ name: 'sftp-live', hostname: '127.0.0.1', port: 22, username: 'u', credentialId: cred.id, tags: [], hostKeyFingerprint: null, hostKeyTrusted: false });
    const sftp = store.createSftpSession({ hostId: host.id, credentialId: cred.id, rootPath: '/root', fingerprint: '', status: 'ready', lastActiveAt: new Date().toISOString(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    assert.equal(store.hostHasLiveSessions(host.id), true);
    store.updateSftpSession(sftp.id, { closedAt: new Date().toISOString() });
    assert.equal(store.hostHasLiveSessions(host.id), false);
    assert.equal(store.deleteHost(host.id), true);
    assert.equal(store.getSftpSession(sftp.id), null);
    assert.notEqual(store.getCredential(cred.id), null, 'credential survives host deletion');
  });
});
