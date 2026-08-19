const crypto = require('crypto');
const { query } = require('../db/pool');

let lastIssuedTokenForTests = null;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function requestLink(email) {
  const token = crypto.randomBytes(24).toString('hex');
  lastIssuedTokenForTests = token; // test-only hook; production sends this via SES instead
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
  await query(
    `INSERT INTO magic_link_tokens (email, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [email, hashToken(token), expiresAt]
  );
  return token;
}

async function verify(email, token) {
  // Atomically claim the token: the UPDATE's WHERE clause re-checks used_at/expires_at
  // under the row lock it acquires, so concurrent callers racing the same token can
  // never both succeed (a plain SELECT-then-UPDATE would be a TOCTOU race here).
  const { rows } = await query(
    `UPDATE magic_link_tokens
     SET used_at = now()
     WHERE email = $1 AND token_hash = $2 AND used_at IS NULL AND expires_at > now()
     RETURNING id`,
    [email, hashToken(token)]
  );
  if (rows.length === 0) return null;

  let { rows: adminRows } = await query(`SELECT id FROM admins WHERE email = $1`, [email]);
  if (adminRows.length === 0) {
    const inserted = await query(
      `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
      [email]
    );
    adminRows = inserted.rows;
  }
  return adminRows[0].id;
}

module.exports = {
  requestLink,
  verify,
  __lastIssuedTokenForTests: () => lastIssuedTokenForTests,
};
