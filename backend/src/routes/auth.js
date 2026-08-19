const express = require('express');
const magicLink = require('../auth/magicLink');
const { query } = require('../db/pool');
const { signAdminToken, requireAdmin } = require('../auth/middleware');

const router = express.Router();

router.post('/request-link', async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: 'email is required' });
  await magicLink.requestLink(email);
  // v1: the token is logged to the server console (see magicLink.js), not
  // emailed — retrieve it via `pm2 logs backyard-tourney-api`. Real email
  // delivery (e.g. AWS SES) is a follow-up item. Tests read it via
  // __lastIssuedTokenForTests instead of scraping logs.
  res.json({ ok: true });
});

router.post('/verify', async (req, res) => {
  const { email, token } = req.body;
  if (!email || !token) return res.status(400).json({ error: 'email and token are required' });
  const adminId = await magicLink.verify(email, token);
  if (!adminId) return res.status(401).json({ error: 'Invalid or expired token' });
  res.json({ authToken: signAdminToken(adminId) });
});

router.post('/push-token', requireAdmin, async (req, res) => {
  const { expoPushToken } = req.body;
  if (!expoPushToken) return res.status(400).json({ error: 'expoPushToken is required' });
  await query(`UPDATE admins SET expo_push_token = $1 WHERE id = $2`, [expoPushToken, req.adminId]);
  res.json({ ok: true });
});

module.exports = router;
