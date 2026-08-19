const jwt = require('jsonwebtoken');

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

module.exports = { signAdminToken, requireAdmin };
