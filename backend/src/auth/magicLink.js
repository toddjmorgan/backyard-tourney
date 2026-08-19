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
  const { rows } = await query(
    `SELECT id FROM magic_link_tokens
     WHERE email = $1 AND token_hash = $2 AND used_at IS NULL AND expires_at > now()
     ORDER BY id DESC LIMIT 1`,
    [email, hashToken(token)]
  );
  if (rows.length === 0) return null;

  await query(`UPDATE magic_link_tokens SET used_at = now() WHERE id = $1`, [rows[0].id]);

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
