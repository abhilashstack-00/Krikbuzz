// One shared Postgres connection pool for the whole server.
const path = require('node:path');
const { Pool } = require('pg');

// Load backend/.env if there is one. Node has a built-in loader for this, so the project
// doesn't need the dotenv package. On the host, the variables come from its settings instead.
try {
  process.loadEnvFile(path.join(__dirname, '../../.env'));
} catch {
  // Production has no .env file, and that's expected.
}

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Copy backend/.env.example to backend/.env and fill it in.');
}

// For a hosted database that needs TLS, add ?sslmode=require to DATABASE_URL.
// connectionTimeoutMillis makes a connection attempt fail with an error after 10 s if the
// database can't be reached, instead of hanging forever.
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 10000 });

// An idle connection dropped by the database must not crash the server.
pool.on('error', (err) => console.error('[db] idle client error:', err.message));

module.exports = pool;
