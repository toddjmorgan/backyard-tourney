const jwt = require('jsonwebtoken');
const { query } = require('../db/pool');

function signAdminToken(adminId) {
  return jwt.sign({ adminId }, process.env.SESSION_SECRET, { expiresIn: '30d' });
}

function requireAdmin(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing authorization' });
  try {
    const payload = jwt.verify(token, process.env.SESSION_SECRET);
    req.adminId = payload.adminId;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

async function requirePlayer(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing authorization' });
  const { rows } = await query(
    `SELECT id, event_id FROM players WHERE device_session_token = $1`,
    [token]
  );
  if (rows.length === 0) return res.status(401).json({ error: 'Invalid session token' });
  req.playerId = rows[0].id;
  req.eventId = rows[0].event_id;
  next();
}

module.exports = { signAdminToken, requireAdmin, requirePlayer };
