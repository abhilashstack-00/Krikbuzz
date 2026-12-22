// One shared Postgres connection pool for the whole server.
require('../env');
const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Copy backend/.env.example to backend/.env and fill it in.');
}

// For a hosted database that needs TLS, add ?sslmode=require to DATABASE_URL.
// connectionTimeoutMillis makes a connection attempt fail with an error after 10 s if the
// database can't be reached, instead of hanging forever.
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 10000 });

// An idle connection dropped by the database must not crash the server.
pool.on('error', (err) => console.error('[db] idle client error:', err.message));
// Neither must one that drops while it's in use. The query running on it fails, and the code
// that sent the query deals with that, so there's nothing more to do here.
pool.on('connect', (client) => client.on('error', () => {}));

module.exports = pool;
