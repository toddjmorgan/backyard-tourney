require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

function query(text, params) {
  return pool.query(text, params);
}

// Runs `fn` against a single dedicated client wrapped in BEGIN/COMMIT, rolling
// back on any error. Callers must use the `client` passed into `fn` (not the
// module-level `query`/`pool`) for every statement that needs to participate
// in the transaction, or those statements will run on their own separate
// auto-committed connection instead.
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, query, withTransaction };
