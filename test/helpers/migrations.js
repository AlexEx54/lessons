'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// A database with the migrations before `first` applied, so a test can seed the old shape and then migrate.
function migratedBefore(t, first) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT;');
  const directory = path.join(__dirname, '..', '..', 'migrations');
  for (const name of fs.readdirSync(directory).filter(name => /^\d+.*\.sql$/.test(name) && name < first).sort()) {
    db.exec(fs.readFileSync(path.join(directory, name), 'utf8'));
    db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(name, '2026-11-23');
  }
  return db;
}

// createUser expects the latest schema, so a test with an older one writes the row directly.
function insertOldUser(db, { email, displayName, role }) {
  const user = { id: crypto.randomUUID() };
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO users (id, email, password_hash, display_name, role, created_at, updated_at)
    VALUES (?, ?, 'unused', ?, ?, ?, ?)`).run(user.id, email, displayName, role, now, now);
  return user;
}

module.exports = { insertOldUser, migratedBefore };
