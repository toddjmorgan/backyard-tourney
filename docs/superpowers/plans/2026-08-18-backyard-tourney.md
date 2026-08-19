# Backyard Tourney Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the backend API and React Native/Expo mobile app for organizing informal tournaments (round robin or single elimination) with no player accounts, self-reported scores, and push notifications.

**Architecture:** Node/Express + Postgres backend on a single Lightsail instance; React Native/Expo app for iOS+Android with role-based navigation (Admin vs Player). REST + polling only, no WebSockets. Expo's push service delivers notifications.

**Tech Stack:** Node.js, Express, `pg` (raw SQL, no ORM), Postgres, `expo-server-sdk`, React Native (Expo), `expo-notifications`, `expo-router` or React Navigation.

**Spec:** `docs/superpowers/specs/2026-08-18-backyard-tourney-design.md`

## Global Constraints

- No player accounts — players join via event code + name, authorized by a `device_session_token`.
- Two formats only: `round_robin`, `single_elim`. No double elim, no pool play.
- Generic scoring only — no sport-specific rule engines.
- Admin builds teams manually — no player self-pairing.
- Polling/pull-to-refresh only — no WebSockets, no real-time sync layer.
- Graceful-degradation offline handling only — no offline action queueing.
- All money-cost decisions favor the cheapest option (single Lightsail box, local Postgres, Expo push, SES).

---

## Task 1: Backend project scaffold + Postgres schema

**Files:**
- Create: `backend/package.json`
- Create: `backend/src/db/pool.js`
- Create: `backend/src/db/schema.sql`
- Create: `backend/src/db/migrate.js`
- Create: `backend/.env.example`
- Test: `backend/test/db.test.js`

**Interfaces:**
- Produces: `pool` (pg `Pool` instance) and `query(text, params)` from `backend/src/db/pool.js`, used by every later backend task.

- [ ] **Step 1: Initialize the Node project**

```bash
mkdir -p backend/src/db backend/test
cd backend && npm init -y
npm install express pg dotenv expo-server-sdk
npm install -D jest supertest
```

- [ ] **Step 2: Write `backend/.env.example`**

```
DATABASE_URL=postgres://tourney:tourney@localhost:5432/tourney
PORT=3000
SESSION_SECRET=change-me
```

- [ ] **Step 3: Write the schema**

`backend/src/db/schema.sql`:

```sql
CREATE TABLE admins (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE magic_link_tokens (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);

CREATE TABLE events (
  id SERIAL PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id),
  name TEXT NOT NULL,
  sport_label TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('round_robin', 'single_elim')),
  join_code TEXT UNIQUE NOT NULL,
  win_condition_label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE teams (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  name TEXT NOT NULL
);

CREATE TABLE players (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  team_id INTEGER REFERENCES teams(id),
  name TEXT NOT NULL,
  device_session_token TEXT UNIQUE NOT NULL,
  expo_push_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE matches (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  round_number INTEGER NOT NULL,
  team_a_id INTEGER REFERENCES teams(id),
  team_b_id INTEGER REFERENCES teams(id),
  team_a_score INTEGER,
  team_b_score INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'awaiting_confirmation', 'confirmed', 'disputed')),
  reported_by_team_id INTEGER REFERENCES teams(id),
  winner_team_id INTEGER REFERENCES teams(id),
  next_match_id INTEGER REFERENCES matches(id),
  bye BOOLEAN NOT NULL DEFAULT false,
  station_label TEXT
);
```

- [ ] **Step 4: Write the migration runner**

`backend/src/db/migrate.js`:

```js
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

async function migrate() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
  await pool.end();
  console.log('Migration complete');
}

migrate().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

- [ ] **Step 5: Write `backend/src/db/pool.js`**

```js
require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

function query(text, params) {
  return pool.query(text, params);
}

module.exports = { pool, query };
```

- [ ] **Step 6: Write the failing test**

`backend/test/db.test.js`:

```js
const { query, pool } = require('../src/db/pool');

afterAll(() => pool.end());

test('schema has an events table with a format check constraint', async () => {
  const result = await query(
    `INSERT INTO admins (email) VALUES ('test@example.com') RETURNING id`
  );
  const adminId = result.rows[0].id;
  await expect(
    query(
      `INSERT INTO events (admin_id, name, sport_label, format, join_code)
       VALUES ($1, 'Test Event', 'Cornhole', 'not_a_format', 'ABCD')`,
      [adminId]
    )
  ).rejects.toThrow();
});
```

Requires a local Postgres running with a `tourney` database created (`createdb tourney`) and the connection string in `.env`.

- [ ] **Step 7: Run migration, then run the test**

```bash
cd backend
cp .env.example .env
node src/db/migrate.js
npx jest test/db.test.js
```

Expected: PASS (the invalid `format` value is rejected by the CHECK constraint).

- [ ] **Step 8: Commit**

```bash
git add backend/package.json backend/package-lock.json backend/src backend/test backend/.env.example
git commit -m "feat: backend scaffold and Postgres schema"
```

---

## Task 2: Bracket engine — round robin

**Files:**
- Create: `backend/src/bracket/roundRobin.js`
- Test: `backend/test/bracket/roundRobin.test.js`

**Interfaces:**
- Produces: `generateRoundRobinMatches(teamIds: number[]) => Array<{ localId: number, roundNumber: number, teamAId: number, teamBId: number, nextMatchLocalId: null, bye: false }>` — consumed by Task 7 (start event).

- [ ] **Step 1: Write the failing test**

`backend/test/bracket/roundRobin.test.js`:

```js
const { generateRoundRobinMatches } = require('../../src/bracket/roundRobin');

test('generates one match per unique team pair', () => {
  const matches = generateRoundRobinMatches([1, 2, 3, 4]);
  expect(matches).toHaveLength(6); // C(4,2)
  const pairs = matches.map((m) => [m.teamAId, m.teamBId].sort().join('-'));
  expect(new Set(pairs).size).toBe(6);
});

test('throws on fewer than two teams', () => {
  expect(() => generateRoundRobinMatches([1])).toThrow();
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest test/bracket/roundRobin.test.js
```

Expected: FAIL with "Cannot find module '../../src/bracket/roundRobin'".

- [ ] **Step 3: Write the implementation**

`backend/src/bracket/roundRobin.js`:

```js
function generateRoundRobinMatches(teamIds) {
  if (teamIds.length < 2) {
    throw new Error('Round robin requires at least two teams');
  }
  const matches = [];
  let localId = 0;
  for (let i = 0; i < teamIds.length; i++) {
    for (let j = i + 1; j < teamIds.length; j++) {
      matches.push({
        localId: localId++,
        roundNumber: 1,
        teamAId: teamIds[i],
        teamBId: teamIds[j],
        nextMatchLocalId: null,
        bye: false,
      });
    }
  }
  return matches;
}

module.exports = { generateRoundRobinMatches };
```

Round robin has no bracket rounds in the elimination sense — all matches are `roundNumber: 1` and can be played in any order.

- [ ] **Step 4: Run test to verify it passes**

```bash
npx jest test/bracket/roundRobin.test.js
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bracket/roundRobin.js backend/test/bracket/roundRobin.test.js
git commit -m "feat: round robin bracket generator"
```

---

## Task 3: Bracket engine — single elimination with byes

**Files:**
- Create: `backend/src/bracket/singleElim.js`
- Test: `backend/test/bracket/singleElim.test.js`

**Interfaces:**
- Produces: `generateSingleElimMatches(teamIds: number[]) => Array<{ localId: number, roundNumber: number, teamAId: number, teamBId: number|null, nextMatchLocalId: number|null, bye: boolean }>` — consumed by Task 7.

- [ ] **Step 1: Write the failing test**

`backend/test/bracket/singleElim.test.js`:

```js
const { generateSingleElimMatches } = require('../../src/bracket/singleElim');

test('power-of-two team count has no byes', () => {
  const matches = generateSingleElimMatches([1, 2, 3, 4]);
  expect(matches.filter((m) => m.bye)).toHaveLength(0);
  expect(matches.filter((m) => m.roundNumber === 1)).toHaveLength(2);
  expect(matches.filter((m) => m.roundNumber === 2)).toHaveLength(1);
});

test('non-power-of-two team count gets byes in round 1', () => {
  const matches = generateSingleElimMatches([1, 2, 3]);
  const round1 = matches.filter((m) => m.roundNumber === 1);
  expect(round1).toHaveLength(2);
  expect(round1.filter((m) => m.bye)).toHaveLength(1);
});

test('every non-final match points to a next match in the following round', () => {
  const matches = generateSingleElimMatches([1, 2, 3, 4]);
  const byId = new Map(matches.map((m) => [m.localId, m]));
  const finalRound = Math.max(...matches.map((m) => m.roundNumber));
  for (const m of matches) {
    if (m.roundNumber < finalRound) {
      expect(m.nextMatchLocalId).not.toBeNull();
      expect(byId.get(m.nextMatchLocalId).roundNumber).toBe(m.roundNumber + 1);
    } else {
      expect(m.nextMatchLocalId).toBeNull();
    }
  }
});

test('throws on fewer than two teams', () => {
  expect(() => generateSingleElimMatches([1])).toThrow();
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest test/bracket/singleElim.test.js
```

Expected: FAIL with "Cannot find module '../../src/bracket/singleElim'".

- [ ] **Step 3: Write the implementation**

`backend/src/bracket/singleElim.js`:

```js
function nextPowerOfTwo(n) {
  return Math.pow(2, Math.ceil(Math.log2(n)));
}

function generateSingleElimMatches(teamIds) {
  if (teamIds.length < 2) {
    throw new Error('Single elimination requires at least two teams');
  }

  const bracketSize = nextPowerOfTwo(teamIds.length);
  const byeCount = bracketSize - teamIds.length;
  // Slot teams into the bracket; the first `byeCount` teams get a bye.
  const slots = [...teamIds];
  for (let i = 0; i < byeCount; i++) slots.push(null);

  let localId = 0;
  const matches = [];
  let currentRound = [];

  // Round 1
  for (let i = 0; i < slots.length; i += 2) {
    const teamAId = slots[i];
    const teamBId = slots[i + 1];
    const isBye = teamAId === null || teamBId === null;
    currentRound.push({
      localId: localId++,
      roundNumber: 1,
      teamAId: teamAId ?? teamBId,
      teamBId: isBye ? null : teamBId,
      nextMatchLocalId: null,
      bye: isBye,
    });
  }
  matches.push(...currentRound);

  // Subsequent rounds: pair up winners of the previous round two-by-two.
  let roundNumber = 2;
  while (currentRound.length > 1) {
    const nextRound = [];
    for (let i = 0; i < currentRound.length; i += 2) {
      const match = {
        localId: localId++,
        roundNumber,
        teamAId: null,
        teamBId: null,
        nextMatchLocalId: null,
        bye: false,
      };
      currentRound[i].nextMatchLocalId = match.localId;
      currentRound[i + 1].nextMatchLocalId = match.localId;
      nextRound.push(match);
    }
    matches.push(...nextRound);
    currentRound = nextRound;
    roundNumber++;
  }

  return matches;
}

module.exports = { generateSingleElimMatches };
```

Matches in round 2+ start with `teamAId`/`teamBId` as `null` — they're filled in when the feeding matches are confirmed (Task 8 handles advancing winners into `next_match_id`).

- [ ] **Step 4: Run test to verify it passes**

```bash
npx jest test/bracket/singleElim.test.js
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bracket/singleElim.js backend/test/bracket/singleElim.test.js
git commit -m "feat: single elimination bracket generator with byes"
```

---

## Task 4: Admin magic-link auth

**Files:**
- Create: `backend/src/auth/magicLink.js`
- Create: `backend/src/auth/middleware.js`
- Create: `backend/src/routes/auth.js`
- Test: `backend/test/routes/auth.test.js`

**Interfaces:**
- Consumes: `query` from `backend/src/db/pool.js` (Task 1).
- Produces: Express router mounted at `/api/v1/auth` with `POST /request-link`, `POST /verify`. `requireAdmin` middleware (attaches `req.adminId`) from `backend/src/auth/middleware.js`, consumed by every admin-only route in later tasks.

- [ ] **Step 1: Write the failing test**

`backend/test/routes/auth.test.js`:

```js
const request = require('supertest');
const { app } = require('../../src/app');
const { pool } = require('../../src/db/pool');
const { query } = require('../../src/db/pool');

afterAll(() => pool.end());

test('request-link creates a token row and verify logs the admin in', async () => {
  const email = `admin-${Date.now()}@example.com`;

  await request(app)
    .post('/api/v1/auth/request-link')
    .send({ email })
    .expect(200);

  const { rows } = await query(
    `SELECT token_hash FROM magic_link_tokens WHERE email = $1 ORDER BY id DESC LIMIT 1`,
    [email]
  );
  expect(rows).toHaveLength(1);

  // In tests we read the raw token back via a test-only export rather than an email inbox.
  const { __lastIssuedTokenForTests } = require('../../src/auth/magicLink');
  const res = await request(app)
    .post('/api/v1/auth/verify')
    .send({ email, token: __lastIssuedTokenForTests() })
    .expect(200);

  expect(res.body.authToken).toBeTruthy();
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest test/routes/auth.test.js
```

Expected: FAIL — `../../src/app` does not exist yet.

- [ ] **Step 3: Write `backend/src/auth/magicLink.js`**

```js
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
```

- [ ] **Step 4: Write `backend/src/auth/middleware.js`**

```js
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
```

Add `jsonwebtoken` to dependencies: `npm install jsonwebtoken` (run inside `backend/`).

- [ ] **Step 5: Write `backend/src/routes/auth.js`**

```js
const express = require('express');
const magicLink = require('../auth/magicLink');
const { signAdminToken } = require('../auth/middleware');

const router = express.Router();

router.post('/request-link', async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: 'email is required' });
  await magicLink.requestLink(email);
  // Production: send `token` via SES. Tests read it via __lastIssuedTokenForTests.
  res.json({ ok: true });
});

router.post('/verify', async (req, res) => {
  const { email, token } = req.body;
  const adminId = await magicLink.verify(email, token);
  if (!adminId) return res.status(401).json({ error: 'Invalid or expired token' });
  res.json({ authToken: signAdminToken(adminId) });
});

module.exports = router;
```

- [ ] **Step 6: Write `backend/src/app.js`**

```js
const express = require('express');
const authRoutes = require('./routes/auth');

const app = express();
app.use(express.json());
app.use('/api/v1/auth', authRoutes);

module.exports = { app };
```

- [ ] **Step 7: Run test to verify it passes**

```bash
npx jest test/routes/auth.test.js
```

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add backend/src/auth backend/src/routes/auth.js backend/src/app.js backend/test/routes/auth.test.js backend/package.json backend/package-lock.json
git commit -m "feat: admin magic-link auth"
```

---

## Task 5: Event creation + player join

**Files:**
- Create: `backend/src/routes/events.js`
- Modify: `backend/src/app.js`
- Test: `backend/test/routes/events.test.js`

**Interfaces:**
- Consumes: `requireAdmin` (Task 4), `query` (Task 1).
- Produces: `POST /api/v1/events` (admin), `GET /api/v1/events/:id`, `POST /api/v1/events/:id/join` (player) — the join response shape `{ deviceSessionToken, playerId }` is consumed by Task 6 (team builder) and the mobile Player stack (Task 14).
- Produces: `requirePlayer` middleware (attaches `req.playerId`, `req.eventId`) consumed by Tasks 6 and 8.

- [ ] **Step 1: Write the failing test**

`backend/test/routes/events.test.js`:

```js
const request = require('supertest');
const { app } = require('../../src/app');
const { pool, query } = require('../../src/db/pool');
const { signAdminToken } = require('../../src/auth/middleware');

afterAll(() => pool.end());

async function makeAdmin() {
  const { rows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}-${Math.random()}@example.com`]
  );
  return rows[0].id;
}

test('admin creates an event and a player can join with the code', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);

  const createRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Cornhole Classic', sportLabel: 'Cornhole', format: 'round_robin', winConditionLabel: 'First to 21' })
    .expect(200);

  expect(createRes.body.joinCode).toBeTruthy();
  const eventId = createRes.body.id;

  const joinRes = await request(app)
    .post(`/api/v1/events/${eventId}/join`)
    .send({ joinCode: createRes.body.joinCode, name: 'Todd' })
    .expect(200);

  expect(joinRes.body.deviceSessionToken).toBeTruthy();
  expect(joinRes.body.playerId).toBeTruthy();
});

test('joining with the wrong code fails', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);
  const createRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Euchre Night', sportLabel: 'Euchre', format: 'single_elim', winConditionLabel: '' })
    .expect(200);

  await request(app)
    .post(`/api/v1/events/${createRes.body.id}/join`)
    .send({ joinCode: 'WRONG-CODE', name: 'Todd' })
    .expect(404);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest test/routes/events.test.js
```

Expected: FAIL — route not mounted yet (404 on create).

- [ ] **Step 3: Write `backend/src/routes/events.js`**

```js
const express = require('express');
const crypto = require('crypto');
const { query } = require('../db/pool');
const { requireAdmin } = require('../auth/middleware');

const router = express.Router();

function generateJoinCode() {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

router.post('/', requireAdmin, async (req, res) => {
  const { name, sportLabel, format, winConditionLabel } = req.body;
  if (!name || !sportLabel || !['round_robin', 'single_elim'].includes(format)) {
    return res.status(400).json({ error: 'name, sportLabel, and a valid format are required' });
  }
  const joinCode = generateJoinCode();
  const { rows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code, win_condition_label)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, join_code`,
    [req.adminId, name, sportLabel, format, joinCode, winConditionLabel || '']
  );
  res.json({ id: rows[0].id, joinCode: rows[0].join_code });
});

router.get('/:id', async (req, res) => {
  const { rows } = await query(`SELECT * FROM events WHERE id = $1`, [req.params.id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Event not found' });
  res.json(rows[0]);
});

router.post('/:id/join', async (req, res) => {
  const { joinCode, name } = req.body;
  if (!joinCode || !name) return res.status(400).json({ error: 'joinCode and name are required' });

  const { rows: eventRows } = await query(
    `SELECT id FROM events WHERE id = $1 AND join_code = $2`,
    [req.params.id, joinCode]
  );
  if (eventRows.length === 0) return res.status(404).json({ error: 'Event or join code not found' });

  const deviceSessionToken = crypto.randomBytes(24).toString('hex');
  const { rows } = await query(
    `INSERT INTO players (event_id, name, device_session_token) VALUES ($1, $2, $3) RETURNING id`,
    [req.params.id, name, deviceSessionToken]
  );
  res.json({ playerId: rows[0].id, deviceSessionToken });
});

module.exports = router;
```

- [ ] **Step 4: Write `requirePlayer` in `backend/src/auth/middleware.js`**

Add to the same file as `requireAdmin`:

```js
const { query } = require('../db/pool');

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
```

- [ ] **Step 5: Mount the router in `backend/src/app.js`**

```js
const eventsRoutes = require('./routes/events');
app.use('/api/v1/events', eventsRoutes);
```

- [ ] **Step 6: Run test to verify it passes**

```bash
npx jest test/routes/events.test.js
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add backend/src/routes/events.js backend/src/auth/middleware.js backend/src/app.js backend/test/routes/events.test.js
git commit -m "feat: event creation and player join"
```

---

## Task 6: Team builder

**Files:**
- Create: `backend/src/routes/teams.js`
- Modify: `backend/src/app.js`
- Test: `backend/test/routes/teams.test.js`

**Interfaces:**
- Consumes: `requireAdmin` (Task 4).
- Produces: `POST /api/v1/events/:id/teams` (create a team), `POST /api/v1/events/:id/teams/:teamId/assign` (assign a player to a team) — consumed by Task 7 (start event needs teams with assigned players) and the mobile Admin team-builder screen (Task 12).

- [ ] **Step 1: Write the failing test**

`backend/test/routes/teams.test.js`:

```js
const request = require('supertest');
const { app } = require('../../src/app');
const { pool, query } = require('../../src/db/pool');
const { signAdminToken } = require('../../src/auth/middleware');

afterAll(() => pool.end());

test('admin creates teams and assigns joined players to them', async () => {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}@example.com`]
  );
  const adminToken = signAdminToken(adminRows[0].id);

  const eventRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Test', sportLabel: 'Cornhole', format: 'round_robin', winConditionLabel: '' });
  const eventId = eventRes.body.id;

  const joinRes = await request(app)
    .post(`/api/v1/events/${eventId}/join`)
    .send({ joinCode: eventRes.body.joinCode, name: 'Todd' });

  const teamRes = await request(app)
    .post(`/api/v1/events/${eventId}/teams`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'The Bean Bandits' })
    .expect(200);

  await request(app)
    .post(`/api/v1/events/${eventId}/teams/${teamRes.body.id}/assign`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ playerId: joinRes.body.playerId })
    .expect(200);

  const { rows } = await query(`SELECT team_id FROM players WHERE id = $1`, [joinRes.body.playerId]);
  expect(rows[0].team_id).toBe(teamRes.body.id);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest test/routes/teams.test.js
```

Expected: FAIL — route not mounted yet.

- [ ] **Step 3: Write `backend/src/routes/teams.js`**

```js
const express = require('express');
const { query } = require('../db/pool');
const { requireAdmin } = require('../auth/middleware');

const router = express.Router({ mergeParams: true });

router.post('/', requireAdmin, async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'name is required' });
  const { rows } = await query(
    `INSERT INTO teams (event_id, name) VALUES ($1, $2) RETURNING id`,
    [req.params.id, name]
  );
  res.json({ id: rows[0].id });
});

router.post('/:teamId/assign', requireAdmin, async (req, res) => {
  const { playerId } = req.body;
  if (!playerId) return res.status(400).json({ error: 'playerId is required' });
  await query(
    `UPDATE players SET team_id = $1 WHERE id = $2 AND event_id = $3`,
    [req.params.teamId, playerId, req.params.id]
  );
  res.json({ ok: true });
});

module.exports = router;
```

- [ ] **Step 4: Mount the router in `backend/src/app.js`**

```js
const teamsRoutes = require('./routes/teams');
app.use('/api/v1/events/:id/teams', teamsRoutes);
```

- [ ] **Step 5: Run test to verify it passes**

```bash
npx jest test/routes/teams.test.js
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/routes/teams.js backend/src/app.js backend/test/routes/teams.test.js
git commit -m "feat: team creation and player assignment"
```

---

## Task 7: Start event (wires the bracket engine into the DB)

**Files:**
- Create: `backend/src/services/startEvent.js`
- Create: `backend/src/routes/startEvent.js`
- Modify: `backend/src/app.js`
- Test: `backend/test/services/startEvent.test.js`

**Interfaces:**
- Consumes: `generateRoundRobinMatches` (Task 2), `generateSingleElimMatches` (Task 3), `query` (Task 1).
- Produces: `POST /api/v1/events/:id/start` (admin) and `startEvent(eventId)` service function, consumed by Task 8's tests as a fixture builder.

- [ ] **Step 1: Write the failing test**

`backend/test/services/startEvent.test.js`:

```js
const { pool, query } = require('../../src/db/pool');
const { startEvent } = require('../../src/services/startEvent');

afterAll(() => pool.end());

async function makeEventWithTeams(format, teamCount) {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}-${Math.random()}@example.com`]
  );
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code)
     VALUES ($1, 'Test', 'Cornhole', $2, $3) RETURNING id`,
    [adminRows[0].id, format, `CODE-${Math.random()}`]
  );
  const eventId = eventRows[0].id;
  const teamIds = [];
  for (let i = 0; i < teamCount; i++) {
    const { rows } = await query(
      `INSERT INTO teams (event_id, name) VALUES ($1, $2) RETURNING id`,
      [eventId, `Team ${i}`]
    );
    teamIds.push(rows[0].id);
  }
  return { eventId, teamIds };
}

test('starting a single-elim event with 3 teams inserts matches with correct next_match_id links', async () => {
  const { eventId } = await makeEventWithTeams('single_elim', 3);
  await startEvent(eventId);

  const { rows: matches } = await query(
    `SELECT * FROM matches WHERE event_id = $1 ORDER BY round_number, id`,
    [eventId]
  );
  expect(matches).toHaveLength(3); // 2 round-1 matches (one a bye) + 1 final
  const round1 = matches.filter((m) => m.round_number === 1);
  const final = matches.filter((m) => m.round_number === 2);
  expect(final).toHaveLength(1);
  for (const m of round1) {
    expect(m.next_match_id).toBe(final[0].id);
  }

  const { rows: eventRows } = await query(`SELECT status FROM events WHERE id = $1`, [eventId]);
  expect(eventRows[0].status).toBe('active');
});

test('starting a round-robin event inserts every team pair once', async () => {
  const { eventId } = await makeEventWithTeams('round_robin', 4);
  await startEvent(eventId);
  const { rows: matches } = await query(`SELECT * FROM matches WHERE event_id = $1`, [eventId]);
  expect(matches).toHaveLength(6);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest test/services/startEvent.test.js
```

Expected: FAIL — `startEvent` module doesn't exist.

- [ ] **Step 3: Write `backend/src/services/startEvent.js`**

```js
const { query } = require('../db/pool');
const { generateRoundRobinMatches } = require('../bracket/roundRobin');
const { generateSingleElimMatches } = require('../bracket/singleElim');

async function startEvent(eventId) {
  const { rows: eventRows } = await query(`SELECT format FROM events WHERE id = $1`, [eventId]);
  if (eventRows.length === 0) throw new Error('Event not found');
  const { format } = eventRows[0];

  const { rows: teamRows } = await query(`SELECT id FROM teams WHERE event_id = $1`, [eventId]);
  const teamIds = teamRows.map((r) => r.id);

  const generated =
    format === 'round_robin'
      ? generateRoundRobinMatches(teamIds)
      : generateSingleElimMatches(teamIds);

  // Pass 1: insert every match, tracking localId -> real DB id.
  const localToDbId = new Map();
  for (const m of generated) {
    const { rows } = await query(
      `INSERT INTO matches (event_id, round_number, team_a_id, team_b_id, bye, status, winner_team_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        eventId,
        m.roundNumber,
        m.teamAId,
        m.teamBId,
        m.bye,
        m.bye ? 'confirmed' : 'pending',
        m.bye ? m.teamAId : null,
      ]
    );
    localToDbId.set(m.localId, rows[0].id);
  }

  // Pass 2: wire up next_match_id now that every match has a real id.
  for (const m of generated) {
    if (m.nextMatchLocalId !== null) {
      await query(`UPDATE matches SET next_match_id = $1 WHERE id = $2`, [
        localToDbId.get(m.nextMatchLocalId),
        localToDbId.get(m.localId),
      ]);
    }
  }

  await query(`UPDATE events SET status = 'active' WHERE id = $1`, [eventId]);
}

module.exports = { startEvent };
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npx jest test/services/startEvent.test.js
```

Expected: PASS.

- [ ] **Step 5: Write the route**

`backend/src/routes/startEvent.js`:

```js
const express = require('express');
const { requireAdmin } = require('../auth/middleware');
const { startEvent } = require('../services/startEvent');

const router = express.Router({ mergeParams: true });

router.post('/', requireAdmin, async (req, res) => {
  await startEvent(req.params.id);
  res.json({ ok: true });
});

module.exports = router;
```

Mount in `backend/src/app.js`:

```js
const startEventRoutes = require('./routes/startEvent');
app.use('/api/v1/events/:id/start', startEventRoutes);
```

- [ ] **Step 6: Commit**

```bash
git add backend/src/services/startEvent.js backend/src/routes/startEvent.js backend/src/app.js backend/test/services/startEvent.test.js
git commit -m "feat: start-event service wiring bracket engines into the DB"
```

---

## Task 8: Score reporting, confirmation, dispute, and admin override

**Files:**
- Create: `backend/src/services/scoring.js`
- Create: `backend/src/routes/matches.js`
- Modify: `backend/src/app.js`
- Test: `backend/test/services/scoring.test.js`

**Interfaces:**
- Consumes: `requirePlayer`, `requireAdmin` (Task 4/5), `startEvent` (Task 7, as a test fixture).
- Produces: `reportScore`, `confirmScore`, `disputeScore`, `overrideScore` from `backend/src/services/scoring.js` — consumed by Task 10 (push triggers wrap these) and the mobile match screens (Tasks 13/14).
- Produces: `POST /api/v1/matches/:id/report`, `POST /api/v1/matches/:id/confirm`, `POST /api/v1/matches/:id/dispute`, `POST /api/v1/admin/matches/:id/override`.

- [ ] **Step 1: Write the failing test**

`backend/test/services/scoring.test.js`:

```js
const { pool, query } = require('../../src/db/pool');
const { startEvent } = require('../../src/services/startEvent');
const { reportScore, confirmScore, disputeScore, overrideScore } = require('../../src/services/scoring');

afterAll(() => pool.end());

async function makeSingleElimEvent(teamCount) {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}-${Math.random()}@example.com`]
  );
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code)
     VALUES ($1, 'Test', 'Cornhole', 'single_elim', $2) RETURNING id`,
    [adminRows[0].id, `CODE-${Math.random()}`]
  );
  const eventId = eventRows[0].id;
  for (let i = 0; i < teamCount; i++) {
    await query(`INSERT INTO teams (event_id, name) VALUES ($1, $2)`, [eventId, `Team ${i}`]);
  }
  await startEvent(eventId);
  const { rows: matches } = await query(
    `SELECT * FROM matches WHERE event_id = $1 ORDER BY round_number, id`,
    [eventId]
  );
  return { eventId, matches };
}

test('report then confirm advances the winner into next_match_id', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);

  await reportScore(match.id, match.team_a_id, 21, 10);
  let { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('awaiting_confirmation');

  await confirmScore(match.id, match.team_b_id);
  ({ rows } = await query(`SELECT status, winner_team_id, next_match_id FROM matches WHERE id = $1`, [match.id]));
  expect(rows[0].status).toBe('confirmed');
  expect(rows[0].winner_team_id).toBe(match.team_a_id);

  const { rows: nextMatchRows } = await query(
    `SELECT team_a_id, team_b_id FROM matches WHERE id = $1`,
    [rows[0].next_match_id]
  );
  expect([nextMatchRows[0].team_a_id, nextMatchRows[0].team_b_id]).toContain(match.team_a_id);
});

test('dispute marks the match disputed, and admin override force-confirms it', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);

  await reportScore(match.id, match.team_a_id, 21, 10);
  await disputeScore(match.id, match.team_b_id);
  let { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('disputed');

  await overrideScore(match.id, 15, 21, match.team_b_id);
  ({ rows } = await query(`SELECT status, winner_team_id, team_a_score, team_b_score FROM matches WHERE id = $1`, [match.id]));
  expect(rows[0].status).toBe('confirmed');
  expect(rows[0].winner_team_id).toBe(match.team_b_id);
  expect(rows[0].team_a_score).toBe(15);
});

test('a team cannot confirm its own reported score', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);
  await reportScore(match.id, match.team_a_id, 21, 10);
  await expect(confirmScore(match.id, match.team_a_id)).rejects.toThrow();
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest test/services/scoring.test.js
```

Expected: FAIL — `../../src/services/scoring` doesn't exist.

- [ ] **Step 3: Write `backend/src/services/scoring.js`**

```js
const { query } = require('../db/pool');

async function advanceWinner(matchId) {
  const { rows } = await query(
    `SELECT winner_team_id, next_match_id FROM matches WHERE id = $1`,
    [matchId]
  );
  const { winner_team_id: winnerTeamId, next_match_id: nextMatchId } = rows[0];
  if (!nextMatchId) return;

  const { rows: nextMatchRows } = await query(
    `SELECT team_a_id, team_b_id FROM matches WHERE id = $1`,
    [nextMatchId]
  );
  const { team_a_id: teamAId } = nextMatchRows[0];
  if (teamAId === null) {
    await query(`UPDATE matches SET team_a_id = $1 WHERE id = $2`, [winnerTeamId, nextMatchId]);
  } else {
    await query(`UPDATE matches SET team_b_id = $1 WHERE id = $2`, [winnerTeamId, nextMatchId]);
  }
}

async function reportScore(matchId, reportingTeamId, teamAScore, teamBScore) {
  await query(
    `UPDATE matches SET team_a_score = $1, team_b_score = $2, status = 'awaiting_confirmation', reported_by_team_id = $3
     WHERE id = $4`,
    [teamAScore, teamBScore, reportingTeamId, matchId]
  );
}

async function confirmScore(matchId, confirmingTeamId) {
  const { rows } = await query(
    `SELECT team_a_id, team_b_id, team_a_score, team_b_score, reported_by_team_id
     FROM matches WHERE id = $1`,
    [matchId]
  );
  const match = rows[0];
  if (match.reported_by_team_id === confirmingTeamId) {
    throw new Error('The reporting team cannot confirm its own score');
  }
  const winnerTeamId = match.team_a_score > match.team_b_score ? match.team_a_id : match.team_b_id;
  await query(
    `UPDATE matches SET status = 'confirmed', winner_team_id = $1 WHERE id = $2`,
    [winnerTeamId, matchId]
  );
  await advanceWinner(matchId);
}

async function disputeScore(matchId) {
  await query(`UPDATE matches SET status = 'disputed' WHERE id = $1`, [matchId]);
}

async function overrideScore(matchId, teamAScore, teamBScore, winnerTeamId) {
  await query(
    `UPDATE matches SET team_a_score = $1, team_b_score = $2, status = 'confirmed', winner_team_id = $3
     WHERE id = $4`,
    [teamAScore, teamBScore, winnerTeamId, matchId]
  );
  await advanceWinner(matchId);
}

module.exports = { reportScore, confirmScore, disputeScore, overrideScore };
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npx jest test/services/scoring.test.js
```

Expected: PASS.

- [ ] **Step 5: Write `backend/src/routes/matches.js`**

```js
const express = require('express');
const { requirePlayer, requireAdmin } = require('../auth/middleware');
const { reportScore, confirmScore, disputeScore, overrideScore } = require('../services/scoring');
const { query } = require('../db/pool');

const router = express.Router();

async function teamIdForPlayer(playerId) {
  const { rows } = await query(`SELECT team_id FROM players WHERE id = $1`, [playerId]);
  return rows[0]?.team_id;
}

router.post('/:id/report', requirePlayer, async (req, res) => {
  const { teamAScore, teamBScore } = req.body;
  const teamId = await teamIdForPlayer(req.playerId);
  await reportScore(req.params.id, teamId, teamAScore, teamBScore);
  res.json({ ok: true });
});

router.post('/:id/confirm', requirePlayer, async (req, res) => {
  const teamId = await teamIdForPlayer(req.playerId);
  try {
    await confirmScore(req.params.id, teamId);
    res.json({ ok: true });
  } catch (err) {
    res.status(409).json({ error: err.message });
  }
});

router.post('/:id/dispute', requirePlayer, async (req, res) => {
  await disputeScore(req.params.id);
  res.json({ ok: true });
});

module.exports = router;

const adminRouter = express.Router();
adminRouter.post('/:id/override', requireAdmin, async (req, res) => {
  const { teamAScore, teamBScore, winnerTeamId } = req.body;
  await overrideScore(req.params.id, teamAScore, teamBScore, winnerTeamId);
  res.json({ ok: true });
});
module.exports.adminRouter = adminRouter;
```

- [ ] **Step 6: Mount both routers in `backend/src/app.js`**

```js
const matchesRoutes = require('./routes/matches');
app.use('/api/v1/matches', matchesRoutes);
app.use('/api/v1/admin/matches', matchesRoutes.adminRouter);
```

- [ ] **Step 7: Commit**

```bash
git add backend/src/services/scoring.js backend/src/routes/matches.js backend/src/app.js backend/test/services/scoring.test.js
git commit -m "feat: score report/confirm/dispute/override with winner advancement"
```

---

## Task 9: Bracket + standings read endpoint

**Files:**
- Create: `backend/src/routes/bracket.js`
- Modify: `backend/src/app.js`
- Test: `backend/test/routes/bracket.test.js`

**Interfaces:**
- Consumes: `startEvent`, `reportScore`, `confirmScore` (Tasks 7/8) as test fixtures.
- Produces: `GET /api/v1/events/:id/bracket` returning `{ matches: [...], standings: [...] | null }` — consumed by the mobile bracket/standings screens (Task 13).

- [ ] **Step 1: Write the failing test**

`backend/test/routes/bracket.test.js`:

```js
const request = require('supertest');
const { app } = require('../../src/app');
const { pool, query } = require('../../src/db/pool');
const { startEvent } = require('../../src/services/startEvent');
const { reportScore, confirmScore } = require('../../src/services/scoring');

afterAll(() => pool.end());

test('bracket endpoint returns matches and round-robin standings computed from confirmed matches', async () => {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}@example.com`]
  );
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code)
     VALUES ($1, 'Test', 'Cornhole', 'round_robin', $2) RETURNING id`,
    [adminRows[0].id, `CODE-${Math.random()}`]
  );
  const eventId = eventRows[0].id;
  const teamIds = [];
  for (let i = 0; i < 2; i++) {
    const { rows } = await query(`INSERT INTO teams (event_id, name) VALUES ($1, $2) RETURNING id`, [eventId, `T${i}`]);
    teamIds.push(rows[0].id);
  }
  await startEvent(eventId);
  const { rows: matches } = await query(`SELECT * FROM matches WHERE event_id = $1`, [eventId]);
  await reportScore(matches[0].id, teamIds[0], 21, 5);
  await confirmScore(matches[0].id, teamIds[1]);

  const res = await request(app).get(`/api/v1/events/${eventId}/bracket`).expect(200);
  expect(res.body.matches).toHaveLength(1);
  const winnerStanding = res.body.standings.find((s) => s.teamId === teamIds[0]);
  expect(winnerStanding.wins).toBe(1);
  expect(winnerStanding.pointDifferential).toBe(16);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest test/routes/bracket.test.js
```

Expected: FAIL — route not mounted yet.

- [ ] **Step 3: Write `backend/src/routes/bracket.js`**

```js
const express = require('express');
const { query } = require('../db/pool');

const router = express.Router({ mergeParams: true });

router.get('/', async (req, res) => {
  const eventId = req.params.id;
  const { rows: eventRows } = await query(`SELECT format FROM events WHERE id = $1`, [eventId]);
  if (eventRows.length === 0) return res.status(404).json({ error: 'Event not found' });

  const { rows: matches } = await query(
    `SELECT * FROM matches WHERE event_id = $1 ORDER BY round_number, id`,
    [eventId]
  );

  let standings = null;
  if (eventRows[0].format === 'round_robin') {
    const confirmed = matches.filter((m) => m.status === 'confirmed' && !m.bye);
    const byTeam = new Map();
    const ensure = (teamId) => {
      if (!byTeam.has(teamId)) byTeam.set(teamId, { teamId, wins: 0, losses: 0, pointDifferential: 0 });
      return byTeam.get(teamId);
    };
    for (const m of confirmed) {
      const a = ensure(m.team_a_id);
      const b = ensure(m.team_b_id);
      a.pointDifferential += m.team_a_score - m.team_b_score;
      b.pointDifferential += m.team_b_score - m.team_a_score;
      if (m.winner_team_id === m.team_a_id) { a.wins++; b.losses++; } else { b.wins++; a.losses++; }
    }
    standings = [...byTeam.values()].sort(
      (x, y) => y.wins - x.wins || y.pointDifferential - x.pointDifferential
    );
  }

  res.json({ matches, standings });
});

module.exports = router;
```

- [ ] **Step 4: Mount in `backend/src/app.js`**

```js
const bracketRoutes = require('./routes/bracket');
app.use('/api/v1/events/:id/bracket', bracketRoutes);
```

- [ ] **Step 5: Run test to verify it passes**

```bash
npx jest test/routes/bracket.test.js
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/routes/bracket.js backend/src/app.js backend/test/routes/bracket.test.js
git commit -m "feat: bracket and standings read endpoint"
```

---

## Task 10: Push notifications wired into match-ready and confirmation-needed events

**Files:**
- Create: `backend/src/services/push.js`
- Modify: `backend/src/services/scoring.js`
- Modify: `backend/src/services/startEvent.js`
- Test: `backend/test/services/push.test.js`

**Interfaces:**
- Consumes: `expo-server-sdk` (installed in Task 1), `query` (Task 1).
- Produces: `sendPushToPlayers(playerIds: number[], title: string, body: string, data?: object)` — consumed by `scoring.js` and `startEvent.js`.

- [ ] **Step 1: Write the failing test**

`backend/test/services/push.test.js`:

```js
jest.mock('expo-server-sdk', () => {
  const sendPushNotificationsAsync = jest.fn().mockResolvedValue([]);
  return {
    Expo: jest.fn().mockImplementation(() => ({ sendPushNotificationsAsync })),
    __sendPushNotificationsAsync: sendPushNotificationsAsync,
  };
});

const { pool, query } = require('../../src/db/pool');
const { sendPushToPlayers } = require('../../src/services/push');
const { __sendPushNotificationsAsync } = require('expo-server-sdk');

afterAll(() => pool.end());

test('sends a push message for every player with a registered token, skips players without one', async () => {
  const { rows: adminRows } = await query(`INSERT INTO admins (email) VALUES ($1) RETURNING id`, [`a-${Date.now()}@example.com`]);
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code) VALUES ($1, 'T', 'Cornhole', 'round_robin', $2) RETURNING id`,
    [adminRows[0].id, `C-${Math.random()}`]
  );
  const { rows: p1 } = await query(
    `INSERT INTO players (event_id, name, device_session_token, expo_push_token) VALUES ($1, 'A', $2, 'ExponentPushToken[aaa]') RETURNING id`,
    [eventRows[0].id, `tok-${Math.random()}`]
  );
  const { rows: p2 } = await query(
    `INSERT INTO players (event_id, name, device_session_token) VALUES ($1, 'B', $2) RETURNING id`,
    [eventRows[0].id, `tok-${Math.random()}`]
  );

  await sendPushToPlayers([p1[0].id, p2[0].id], "You're up!", 'Court 2 vs. The Bean Bandits');

  expect(__sendPushNotificationsAsync).toHaveBeenCalledTimes(1);
  const messages = __sendPushNotificationsAsync.mock.calls[0][0];
  expect(messages).toHaveLength(1);
  expect(messages[0].to).toBe('ExponentPushToken[aaa]');
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest test/services/push.test.js
```

Expected: FAIL — `../../src/services/push` doesn't exist.

- [ ] **Step 3: Write `backend/src/services/push.js`**

```js
const { Expo } = require('expo-server-sdk');
const { query } = require('../db/pool');

const expo = new Expo();

async function sendPushToPlayers(playerIds, title, body, data = {}) {
  if (playerIds.length === 0) return;
  const { rows } = await query(
    `SELECT expo_push_token FROM players WHERE id = ANY($1) AND expo_push_token IS NOT NULL`,
    [playerIds]
  );
  const messages = rows
    .filter((r) => Expo.isExpoPushToken(r.expo_push_token))
    .map((r) => ({ to: r.expo_push_token, sound: 'default', title, body, data }));
  if (messages.length === 0) return;
  await expo.sendPushNotificationsAsync(messages);
}

module.exports = { sendPushToPlayers };
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npx jest test/services/push.test.js
```

Expected: PASS.

- [ ] **Step 5: Wire push into `confirmScore` and `overrideScore` (match-ready trigger) in `backend/src/services/scoring.js`**

Modify `advanceWinner` to notify the newly-filled match's players once both slots are set, and modify `reportScore` to notify the other team's players that confirmation is needed:

```js
const { sendPushToPlayers } = require('./push');

async function playerIdsForTeam(teamId) {
  const { rows } = await query(`SELECT id FROM players WHERE team_id = $1`, [teamId]);
  return rows.map((r) => r.id);
}

async function notifyIfMatchReady(matchId) {
  const { rows } = await query(`SELECT team_a_id, team_b_id, station_label FROM matches WHERE id = $1`, [matchId]);
  const { team_a_id: teamAId, team_b_id: teamBId, station_label: station } = rows[0];
  if (!teamAId || !teamBId) return;
  const playerIds = [...(await playerIdsForTeam(teamAId)), ...(await playerIdsForTeam(teamBId))];
  await sendPushToPlayers(playerIds, "You're up!", station ? `Head to ${station}` : 'Your match is ready');
}
```

Call `notifyIfMatchReady(nextMatchId)` at the end of `advanceWinner` (after the `UPDATE`), and call `sendPushToPlayers(await playerIdsForTeam(otherTeamId), 'Score submitted', 'Confirm the reported score')` at the end of `reportScore` (the "other team" is whichever of `team_a_id`/`team_b_id` isn't the reporting team — fetch the match row first to get both team ids).

- [ ] **Step 6: Wire push into `startEvent` for round-1 matches that are ready immediately**

At the end of `startEvent`, after both passes, call `notifyIfMatchReady` (imported from `scoring.js`, or duplicated as a small shared helper in `push.js` to avoid a circular import — prefer moving `notifyIfMatchReady` into `push.js` and importing it from both `scoring.js` and `startEvent.js`) for every round-1 match that isn't a bye.

- [ ] **Step 7: Run the full backend test suite**

```bash
cd backend && npx jest
```

Expected: all tests PASS.

- [ ] **Step 8: Commit**

```bash
git add backend/src/services/push.js backend/src/services/scoring.js backend/src/services/startEvent.js backend/test/services/push.test.js
git commit -m "feat: push notifications on match-ready and confirmation-needed"
```

---

## Task 11: Mobile app scaffold, navigation, and entry screen

**Files:**
- Create: `mobile/` (Expo app via `create-expo-app`)
- Create: `mobile/App.js`
- Create: `mobile/src/screens/EntryScreen.js`
- Create: `mobile/src/api/client.js`
- Test: `mobile/src/screens/__tests__/EntryScreen.test.js`

**Interfaces:**
- Produces: `apiRequest(path, options)` from `mobile/src/api/client.js`, consumed by every later mobile screen. Reads `EXPO_PUBLIC_API_BASE_URL` from env.
- Produces: navigation routes `CreateEvent`, `JoinEvent`, `AdminEventList`, `PlayerMatch` (stack names other tasks add screens for).

- [ ] **Step 1: Scaffold the Expo app**

```bash
cd /Users/164549/Development/backyard-tourney
npx create-expo-app@latest mobile --template blank
cd mobile
npm install @react-navigation/native @react-navigation/native-stack react-native-screens react-native-safe-area-context expo-notifications
npm install -D jest @testing-library/react-native jest-expo
```

Set `"test": "jest"` and `"jest": { "preset": "jest-expo" }` in `mobile/package.json`.

- [ ] **Step 2: Write `mobile/src/api/client.js`**

```js
const BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL || 'http://localhost:3000/api/v1';

async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`);
  return data;
}

module.exports = { apiRequest };
```

- [ ] **Step 3: Write the failing test**

`mobile/src/screens/__tests__/EntryScreen.test.js`:

```js
import { render, screen } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import EntryScreen from '../EntryScreen';

test('renders Create Event and Join Event actions', () => {
  render(
    <NavigationContainer>
      <EntryScreen navigation={{ navigate: jest.fn() }} />
    </NavigationContainer>
  );
  expect(screen.getByText('Create Event')).toBeTruthy();
  expect(screen.getByText('Join Event')).toBeTruthy();
});
```

- [ ] **Step 4: Run test to verify it fails**

```bash
cd mobile && npx jest EntryScreen
```

Expected: FAIL — `../EntryScreen` doesn't exist.

- [ ] **Step 5: Write `mobile/src/screens/EntryScreen.js`**

```jsx
import { View, Text, Pressable } from 'react-native';

export default function EntryScreen({ navigation }) {
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 16 }}>
      <Pressable onPress={() => navigation.navigate('CreateEvent')}>
        <Text>Create Event</Text>
      </Pressable>
      <Pressable onPress={() => navigation.navigate('JoinEvent')}>
        <Text>Join Event</Text>
      </Pressable>
    </View>
  );
}
```

- [ ] **Step 6: Run test to verify it passes**

```bash
cd mobile && npx jest EntryScreen
```

Expected: PASS.

- [ ] **Step 7: Write `mobile/App.js` with the navigation shell**

```jsx
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import EntryScreen from './src/screens/EntryScreen';

const Stack = createNativeStackNavigator();

export default function App() {
  return (
    <NavigationContainer>
      <Stack.Navigator initialRouteName="Entry">
        <Stack.Screen name="Entry" component={EntryScreen} options={{ title: 'Backyard Tourney' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
```

`CreateEvent`, `JoinEvent`, `AdminEventList`, and `PlayerMatch` screens are added to this navigator in Tasks 12 and 14 — this task only needs `Entry` wired up so the app boots.

- [ ] **Step 8: Commit**

```bash
git add mobile
git commit -m "feat: mobile app scaffold, navigation shell, entry screen"
```

---

## Task 12: Admin flow — create event, magic-link login, event detail, team builder

**Files:**
- Create: `mobile/src/screens/CreateEventScreen.js`
- Create: `mobile/src/screens/AdminLoginScreen.js`
- Create: `mobile/src/screens/AdminEventDetailScreen.js`
- Modify: `mobile/App.js`
- Test: `mobile/src/screens/__tests__/CreateEventScreen.test.js`

**Interfaces:**
- Consumes: `apiRequest` (Task 11), `POST /auth/request-link`, `POST /auth/verify`, `POST /events`, `POST /events/:id/teams`, `POST /events/:id/teams/:teamId/assign` (backend Tasks 4-6).
- Produces: screens registered as `AdminLogin`, `CreateEvent`, `AdminEventDetail` in the navigator, consumed by Task 13.

- [ ] **Step 1: Write the failing test**

`mobile/src/screens/__tests__/CreateEventScreen.test.js`:

```js
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import CreateEventScreen from '../CreateEventScreen';
import { apiRequest } from '../../api/client';

jest.mock('../../api/client', () => ({ apiRequest: jest.fn() }));

test('submitting the form creates an event and navigates to the detail screen with the join code', async () => {
  apiRequest.mockResolvedValue({ id: 42, joinCode: 'CORN-1234' });
  const navigate = jest.fn();

  render(<CreateEventScreen navigation={{ navigate }} route={{ params: { adminToken: 'tok' } }} />);

  fireEvent.changeText(screen.getByPlaceholderText('Event name'), 'Cornhole Classic');
  fireEvent.changeText(screen.getByPlaceholderText('Sport'), 'Cornhole');
  fireEvent.press(screen.getByText('Create'));

  await waitFor(() => expect(navigate).toHaveBeenCalledWith('AdminEventDetail', { eventId: 42, adminToken: 'tok' }));
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd mobile && npx jest CreateEventScreen
```

Expected: FAIL — `../CreateEventScreen` doesn't exist.

- [ ] **Step 3: Write `mobile/src/screens/CreateEventScreen.js`**

```jsx
import { useState } from 'react';
import { View, TextInput, Pressable, Text } from 'react-native';
import { apiRequest } from '../api/client';

export default function CreateEventScreen({ navigation, route }) {
  const { adminToken } = route.params;
  const [name, setName] = useState('');
  const [sportLabel, setSportLabel] = useState('');
  const [format, setFormat] = useState('round_robin');

  async function handleCreate() {
    const res = await apiRequest('/events', {
      method: 'POST',
      token: adminToken,
      body: { name, sportLabel, format, winConditionLabel: '' },
    });
    navigation.navigate('AdminEventDetail', { eventId: res.id, adminToken });
  }

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <TextInput placeholder="Event name" value={name} onChangeText={setName} />
      <TextInput placeholder="Sport" value={sportLabel} onChangeText={setSportLabel} />
      <Pressable onPress={() => setFormat('round_robin')}>
        <Text>Round Robin {format === 'round_robin' ? '✓' : ''}</Text>
      </Pressable>
      <Pressable onPress={() => setFormat('single_elim')}>
        <Text>Single Elimination {format === 'single_elim' ? '✓' : ''}</Text>
      </Pressable>
      <Pressable onPress={handleCreate}>
        <Text>Create</Text>
      </Pressable>
    </View>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd mobile && npx jest CreateEventScreen
```

Expected: PASS.

- [ ] **Step 5: Write `mobile/src/screens/AdminLoginScreen.js`** (request-link + verify-code form; on success navigates to `CreateEvent` with the returned `adminToken`)

```jsx
import { useState } from 'react';
import { View, TextInput, Pressable, Text } from 'react-native';
import { apiRequest } from '../api/client';

export default function AdminLoginScreen({ navigation }) {
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [linkRequested, setLinkRequested] = useState(false);

  async function requestLink() {
    await apiRequest('/auth/request-link', { method: 'POST', body: { email } });
    setLinkRequested(true);
  }

  async function verify() {
    const res = await apiRequest('/auth/verify', { method: 'POST', body: { email, token } });
    navigation.navigate('CreateEvent', { adminToken: res.authToken });
  }

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <TextInput placeholder="Email" value={email} onChangeText={setEmail} autoCapitalize="none" />
      {!linkRequested ? (
        <Pressable onPress={requestLink}><Text>Send login link</Text></Pressable>
      ) : (
        <>
          <TextInput placeholder="Code from email" value={token} onChangeText={setToken} />
          <Pressable onPress={verify}><Text>Log in</Text></Pressable>
        </>
      )}
    </View>
  );
}
```

- [ ] **Step 6: Write `mobile/src/screens/AdminEventDetailScreen.js`** — fetches the event, lists joined players (via a new lightweight `GET /events/:id/players` — add this one-line endpoint to `backend/src/routes/events.js` returning `SELECT id, name, team_id FROM players WHERE event_id = $1`), lets the admin create teams (calls `POST /events/:id/teams`) and assign players to them (calls `.../assign`), and has a "Start Event" button calling `POST /events/:id/start` that navigates to `AdminBracket` (added in Task 13).

```jsx
import { useEffect, useState, useCallback } from 'react';
import { View, Text, TextInput, Pressable, FlatList } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { apiRequest } from '../api/client';

export default function AdminEventDetailScreen({ navigation, route }) {
  const { eventId, adminToken } = route.params;
  const [event, setEvent] = useState(null);
  const [players, setPlayers] = useState([]);
  const [teamName, setTeamName] = useState('');

  const load = useCallback(async () => {
    setEvent(await apiRequest(`/events/${eventId}`));
    setPlayers(await apiRequest(`/events/${eventId}/players`));
  }, [eventId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function createTeam() {
    await apiRequest(`/events/${eventId}/teams`, { method: 'POST', token: adminToken, body: { name: teamName } });
    setTeamName('');
    load();
  }

  async function assign(playerId, teamId) {
    await apiRequest(`/events/${eventId}/teams/${teamId}/assign`, { method: 'POST', token: adminToken, body: { playerId } });
    load();
  }

  async function start() {
    await apiRequest(`/events/${eventId}/start`, { method: 'POST', token: adminToken });
    navigation.navigate('AdminBracket', { eventId, adminToken });
  }

  if (!event) return <Text>Loading…</Text>;

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <Text>{event.name} — code: {event.join_code}</Text>
      <TextInput placeholder="Team name" value={teamName} onChangeText={setTeamName} />
      <Pressable onPress={createTeam}><Text>Add team</Text></Pressable>
      <FlatList
        data={players}
        keyExtractor={(p) => String(p.id)}
        renderItem={({ item }) => <Text>{item.name} {item.team_id ? `(team ${item.team_id})` : '(unassigned)'}</Text>}
      />
      <Pressable onPress={start}><Text>Start Event</Text></Pressable>
    </View>
  );
}
```

- [ ] **Step 7: Add `GET /:id/players` to `backend/src/routes/events.js`**

```js
router.get('/:id/players', async (req, res) => {
  const { rows } = await query(`SELECT id, name, team_id FROM players WHERE event_id = $1`, [req.params.id]);
  res.json(rows);
});
```

- [ ] **Step 8: Register the new screens in `mobile/App.js`**

```jsx
import AdminLoginScreen from './src/screens/AdminLoginScreen';
import CreateEventScreen from './src/screens/CreateEventScreen';
import AdminEventDetailScreen from './src/screens/AdminEventDetailScreen';

// inside <Stack.Navigator>:
<Stack.Screen name="AdminLogin" component={AdminLoginScreen} />
<Stack.Screen name="CreateEvent" component={CreateEventScreen} />
<Stack.Screen name="AdminEventDetail" component={AdminEventDetailScreen} />
```

Wire `EntryScreen`'s "Create Event" button to navigate to `AdminLogin` instead of `CreateEvent` directly (login happens first): change `navigation.navigate('CreateEvent')` to `navigation.navigate('AdminLogin')` in `mobile/src/screens/EntryScreen.js`.

- [ ] **Step 9: Run the mobile test suite**

```bash
cd mobile && npx jest
```

Expected: all tests PASS.

- [ ] **Step 10: Commit**

```bash
git add mobile backend/src/routes/events.js
git commit -m "feat: admin login, create-event, and event-detail/team-builder screens"
```

---

## Task 13: Admin bracket/standings view and dispute-resolution screen

**Files:**
- Create: `mobile/src/screens/AdminBracketScreen.js`
- Create: `mobile/src/screens/AdminMatchOverrideScreen.js`
- Modify: `mobile/App.js`
- Test: `mobile/src/screens/__tests__/AdminBracketScreen.test.js`

**Interfaces:**
- Consumes: `GET /events/:id/bracket` (backend Task 9), `POST /admin/matches/:id/override` (backend Task 8).
- Produces: `AdminBracket`, `AdminMatchOverride` routes.

- [ ] **Step 1: Write the failing test**

`mobile/src/screens/__tests__/AdminBracketScreen.test.js`:

```js
import { render, screen, waitFor } from '@testing-library/react-native';
import AdminBracketScreen from '../AdminBracketScreen';
import { apiRequest } from '../../api/client';

jest.mock('../../api/client', () => ({ apiRequest: jest.fn() }));

test('shows disputed matches with a resolve action', async () => {
  apiRequest.mockResolvedValue({
    matches: [{ id: 1, status: 'disputed', team_a_id: 1, team_b_id: 2, team_a_score: 21, team_b_score: 19 }],
    standings: null,
  });

  render(<AdminBracketScreen navigation={{ navigate: jest.fn() }} route={{ params: { eventId: 5, adminToken: 'tok' } }} />);

  await waitFor(() => expect(screen.getByText(/Resolve/)).toBeTruthy());
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd mobile && npx jest AdminBracketScreen
```

Expected: FAIL — `../AdminBracketScreen` doesn't exist.

- [ ] **Step 3: Write `mobile/src/screens/AdminBracketScreen.js`**

```jsx
import { useCallback, useState } from 'react';
import { View, Text, Pressable, FlatList } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { apiRequest } from '../api/client';

export default function AdminBracketScreen({ navigation, route }) {
  const { eventId, adminToken } = route.params;
  const [matches, setMatches] = useState([]);
  const [standings, setStandings] = useState(null);

  const load = useCallback(async () => {
    const res = await apiRequest(`/events/${eventId}/bracket`);
    setMatches(res.matches);
    setStandings(res.standings);
  }, [eventId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <View style={{ padding: 16 }}>
      {standings && (
        <FlatList
          data={standings}
          keyExtractor={(s) => String(s.teamId)}
          renderItem={({ item }) => <Text>Team {item.teamId}: {item.wins}-{item.losses}</Text>}
        />
      )}
      <FlatList
        data={matches}
        keyExtractor={(m) => String(m.id)}
        renderItem={({ item }) => (
          <View>
            <Text>Match {item.id}: {item.team_a_id} vs {item.team_b_id} — {item.status}</Text>
            {item.status === 'disputed' && (
              <Pressable onPress={() => navigation.navigate('AdminMatchOverride', { match: item, eventId, adminToken })}>
                <Text>Resolve dispute</Text>
              </Pressable>
            )}
          </View>
        )}
      />
    </View>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd mobile && npx jest AdminBracketScreen
```

Expected: PASS.

- [ ] **Step 5: Write `mobile/src/screens/AdminMatchOverrideScreen.js`**

```jsx
import { useState } from 'react';
import { View, TextInput, Pressable, Text } from 'react-native';
import { apiRequest } from '../api/client';

export default function AdminMatchOverrideScreen({ navigation, route }) {
  const { match, adminToken } = route.params;
  const [teamAScore, setTeamAScore] = useState(String(match.team_a_score ?? ''));
  const [teamBScore, setTeamBScore] = useState(String(match.team_b_score ?? ''));

  async function submit() {
    const a = parseInt(teamAScore, 10);
    const b = parseInt(teamBScore, 10);
    const winnerTeamId = a > b ? match.team_a_id : match.team_b_id;
    await apiRequest(`/admin/matches/${match.id}/override`, {
      method: 'POST',
      token: adminToken,
      body: { teamAScore: a, teamBScore: b, winnerTeamId },
    });
    navigation.goBack();
  }

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <TextInput value={teamAScore} onChangeText={setTeamAScore} keyboardType="numeric" />
      <TextInput value={teamBScore} onChangeText={setTeamBScore} keyboardType="numeric" />
      <Pressable onPress={submit}><Text>Save final score</Text></Pressable>
    </View>
  );
}
```

- [ ] **Step 6: Register both screens in `mobile/App.js`**

```jsx
import AdminBracketScreen from './src/screens/AdminBracketScreen';
import AdminMatchOverrideScreen from './src/screens/AdminMatchOverrideScreen';

<Stack.Screen name="AdminBracket" component={AdminBracketScreen} />
<Stack.Screen name="AdminMatchOverride" component={AdminMatchOverrideScreen} />
```

- [ ] **Step 7: Commit**

```bash
git add mobile
git commit -m "feat: admin bracket/standings view and dispute override screen"
```

---

## Task 14: Player flow — join, current match, report score

**Files:**
- Create: `mobile/src/screens/JoinEventScreen.js`
- Create: `mobile/src/screens/PlayerMatchScreen.js`
- Modify: `mobile/App.js`
- Test: `mobile/src/screens/__tests__/PlayerMatchScreen.test.js`

**Interfaces:**
- Consumes: `POST /events/:id/join` (backend Task 5), `GET /events/:id/bracket` (Task 9), `POST /matches/:id/report`, `POST /matches/:id/confirm` (backend Task 8).
- Produces: `JoinEvent`, `PlayerMatch` routes.

- [ ] **Step 1: Write `mobile/src/screens/JoinEventScreen.js`** (event code + name form; on success navigates to `PlayerMatch` with `deviceSessionToken`)

```jsx
import { useState } from 'react';
import { View, TextInput, Pressable, Text } from 'react-native';
import { apiRequest } from '../api/client';

export default function JoinEventScreen({ navigation }) {
  const [eventId, setEventId] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [name, setName] = useState('');

  async function join() {
    const res = await apiRequest(`/events/${eventId}/join`, { method: 'POST', body: { joinCode, name } });
    navigation.navigate('PlayerMatch', { eventId, deviceSessionToken: res.deviceSessionToken, playerId: res.playerId });
  }

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <TextInput placeholder="Event ID" value={eventId} onChangeText={setEventId} keyboardType="numeric" />
      <TextInput placeholder="Join code" value={joinCode} onChangeText={setJoinCode} autoCapitalize="characters" />
      <TextInput placeholder="Your name" value={name} onChangeText={setName} />
      <Pressable onPress={join}><Text>Join</Text></Pressable>
    </View>
  );
}
```

(A join code alone is unique per event already, but the route is `/events/:id/join` — v1 asks for the numeric event ID too rather than adding a global code-lookup endpoint. This is a deliberate v1 simplification worth revisiting if event IDs prove annoying to share.)

- [ ] **Step 2: Write the failing test**

`mobile/src/screens/__tests__/PlayerMatchScreen.test.js`:

```js
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import PlayerMatchScreen from '../PlayerMatchScreen';
import { apiRequest } from '../../api/client';

jest.mock('../../api/client', () => ({ apiRequest: jest.fn() }));

test('shows the report-score form for the players own pending match', async () => {
  apiRequest.mockResolvedValue({
    matches: [{ id: 9, status: 'pending', team_a_id: 1, team_b_id: 2 }],
    standings: null,
  });

  render(
    <PlayerMatchScreen
      navigation={{ navigate: jest.fn() }}
      route={{ params: { eventId: 5, deviceSessionToken: 'tok', playerId: 1, teamId: 1 } }}
    />
  );

  await waitFor(() => expect(screen.getByText('Report Score')).toBeTruthy());
});
```

- [ ] **Step 3: Run test to verify it fails**

```bash
cd mobile && npx jest PlayerMatchScreen
```

Expected: FAIL — `../PlayerMatchScreen` doesn't exist.

- [ ] **Step 4: Write `mobile/src/screens/PlayerMatchScreen.js`**

```jsx
import { useCallback, useState } from 'react';
import { View, Text, TextInput, Pressable } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { apiRequest } from '../api/client';

export default function PlayerMatchScreen({ route }) {
  const { eventId, deviceSessionToken, teamId } = route.params;
  const [matches, setMatches] = useState([]);
  const [teamAScore, setTeamAScore] = useState('');
  const [teamBScore, setTeamBScore] = useState('');

  const load = useCallback(async () => {
    const res = await apiRequest(`/events/${eventId}/bracket`);
    setMatches(res.matches);
  }, [eventId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const myMatch = matches.find(
    (m) => (m.team_a_id === teamId || m.team_b_id === teamId) && ['pending', 'awaiting_confirmation'].includes(m.status)
  );

  async function report() {
    await apiRequest(`/matches/${myMatch.id}/report`, {
      method: 'POST',
      token: deviceSessionToken,
      body: { teamAScore: parseInt(teamAScore, 10), teamBScore: parseInt(teamBScore, 10) },
    });
    load();
  }

  async function confirm() {
    await apiRequest(`/matches/${myMatch.id}/confirm`, { method: 'POST', token: deviceSessionToken });
    load();
  }

  if (!myMatch) return <Text>No match ready yet — check back soon.</Text>;

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <Text>Match vs team {myMatch.team_a_id === teamId ? myMatch.team_b_id : myMatch.team_a_id}</Text>
      {myMatch.status === 'pending' && (
        <>
          <TextInput placeholder="Your team score" value={teamAScore} onChangeText={setTeamAScore} keyboardType="numeric" />
          <TextInput placeholder="Opponent score" value={teamBScore} onChangeText={setTeamBScore} keyboardType="numeric" />
          <Pressable onPress={report}><Text>Report Score</Text></Pressable>
        </>
      )}
      {myMatch.status === 'awaiting_confirmation' && myMatch.reported_by_team_id !== teamId && (
        <Pressable onPress={confirm}><Text>Confirm Score</Text></Pressable>
      )}
    </View>
  );
}
```

- [ ] **Step 5: Run test to verify it passes**

```bash
cd mobile && npx jest PlayerMatchScreen
```

Expected: PASS.

- [ ] **Step 6: Register screens in `mobile/App.js`**, and wire `EntryScreen`'s "Join Event" button to navigate to `JoinEvent`:

```jsx
import JoinEventScreen from './src/screens/JoinEventScreen';
import PlayerMatchScreen from './src/screens/PlayerMatchScreen';

<Stack.Screen name="JoinEvent" component={JoinEventScreen} />
<Stack.Screen name="PlayerMatch" component={PlayerMatchScreen} />
```

- [ ] **Step 7: Commit**

```bash
git add mobile
git commit -m "feat: player join, current-match, and score-report/confirm screens"
```

---

## Task 15: Push registration, deep linking, and offline graceful degradation

**Files:**
- Create: `mobile/src/push/registerForPush.js`
- Modify: `mobile/src/screens/JoinEventScreen.js`
- Modify: `mobile/src/screens/AdminLoginScreen.js`
- Modify: `mobile/src/api/client.js`
- Modify: `mobile/App.js`
- Test: `mobile/src/push/__tests__/registerForPush.test.js`

**Interfaces:**
- Consumes: `expo-notifications` (installed Task 11), `apiRequest` (Task 11).
- Produces: `registerForPush() => Promise<string|null>` (returns an Expo push token or `null` if permission denied), consumed by the join and login flows.

- [ ] **Step 1: Write the failing test**

`mobile/src/push/__tests__/registerForPush.test.js`:

```js
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn().mockResolvedValue({ data: 'ExponentPushToken[xyz]' }),
}));

const { registerForPush } = require('../registerForPush');

test('returns the Expo push token when permission is already granted', async () => {
  const token = await registerForPush();
  expect(token).toBe('ExponentPushToken[xyz]');
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd mobile && npx jest registerForPush
```

Expected: FAIL — module doesn't exist.

- [ ] **Step 3: Write `mobile/src/push/registerForPush.js`**

```js
const Notifications = require('expo-notifications');

async function registerForPush() {
  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let status = existingStatus;
  if (status !== 'granted') {
    const req = await Notifications.requestPermissionsAsync();
    status = req.status;
  }
  if (status !== 'granted') return null;
  const { data } = await Notifications.getExpoPushTokenAsync();
  return data;
}

module.exports = { registerForPush };
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd mobile && npx jest registerForPush
```

Expected: PASS.

- [ ] **Step 5: Wire registration into join and login flows**

In `JoinEventScreen.js`, before calling `/events/:id/join`, call `const expoPushToken = await registerForPush();` and include it in the join request body; add an optional `expoPushToken` field to the backend's `POST /events/:id/join` handler (`backend/src/routes/events.js`) that, if present, is stored on the inserted player row (`INSERT INTO players (..., expo_push_token) VALUES (..., $4)`).

Similarly in `AdminLoginScreen.js`, register for push after a successful `verify()` and send the token to a small new `POST /api/v1/auth/push-token` endpoint (admin-authenticated) that stores it on the `admins` row — this requires adding an `expo_push_token` column to `admins` in a follow-up migration statement in `backend/src/db/schema.sql` (`ALTER TABLE admins ADD COLUMN expo_push_token TEXT;`, applied by re-running `node src/db/migrate.js`).

- [ ] **Step 6: Add graceful-degradation network handling to `mobile/src/api/client.js`**

Wrap the `fetch` call so network failures (not HTTP error responses, which already throw with a message) produce a clear, catchable error distinct from a validation error:

```js
async function apiRequest(path, { method = 'GET', body, token } = {}) {
  let res;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    const offlineError = new Error('You appear to be offline. Check your connection and try again.');
    offlineError.isOffline = true;
    throw offlineError;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`);
  return data;
}
```

Screens that poll (`AdminEventDetailScreen`, `AdminBracketScreen`, `PlayerMatchScreen`) should catch this in their `load()` functions and keep showing the last-successful data with a small "offline, retrying…" text instead of clearing state — e.g. wrap the body of each `load()` in `try { ... } catch (err) { setOfflineMessage(err.isOffline ? err.message : null); }` and render `{offlineMessage && <Text>{offlineMessage}</Text>}` above the existing content.

- [ ] **Step 7: Add deep-link handling for notification taps in `mobile/App.js`**

```jsx
import { useEffect, useRef } from 'react';
import * as Notifications from 'expo-notifications';

// inside App(), alongside the existing NavigationContainer setup:
const navigationRef = useRef(null);

useEffect(() => {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data;
    if (data?.eventId && navigationRef.current) {
      navigationRef.current.navigate('PlayerMatch', { eventId: data.eventId });
    }
  });
  return () => sub.remove();
}, []);
```

Pass `ref={navigationRef}` to `<NavigationContainer>`. This requires the backend's `sendPushToPlayers` calls in `scoring.js`/`startEvent.js` (Task 10) to include `{ eventId }` in the `data` payload — update those call sites to pass `{ eventId: match.event_id }` as the fourth argument.

- [ ] **Step 8: Run the full mobile test suite**

```bash
cd mobile && npx jest
```

Expected: all tests PASS.

- [ ] **Step 9: Commit**

```bash
git add mobile backend/src/routes/events.js backend/src/routes/auth.js backend/src/db/schema.sql backend/src/services/scoring.js backend/src/services/startEvent.js
git commit -m "feat: push token registration, deep links, and offline graceful degradation"
```

---

## Task 16: Deployment to a single Lightsail instance

**Files:**
- Create: `deploy/provision.sh`
- Create: `deploy/nginx.conf`
- Create: `deploy/ecosystem.config.js` (PM2 config)
- Create: `deploy/README.md`

**Interfaces:**
- Consumes: nothing from earlier tasks programmatically — this is operational setup for the backend built in Tasks 1-10.

- [ ] **Step 1: Write `deploy/provision.sh`** — a one-time setup script to run on a fresh Lightsail Ubuntu instance:

```bash
#!/usr/bin/env bash
set -euo pipefail

# Node
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# Postgres
sudo apt-get install -y postgresql
sudo -u postgres createuser tourney
sudo -u postgres createdb tourney -O tourney
sudo -u postgres psql -c "ALTER USER tourney WITH PASSWORD 'CHANGE_ME';"

# nginx + certbot
sudo apt-get install -y nginx certbot python3-certbot-nginx

# PM2
sudo npm install -g pm2
pm2 startup systemd
```

- [ ] **Step 2: Write `deploy/nginx.conf`**

```nginx
server {
    listen 80;
    server_name api.yourdomain.example;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

Note in `deploy/README.md` that after copying this to `/etc/nginx/sites-available/backyard-tourney`, symlinking into `sites-enabled`, and reloading nginx, run `sudo certbot --nginx -d api.yourdomain.example` to provision TLS.

- [ ] **Step 3: Write `deploy/ecosystem.config.js`**

```js
module.exports = {
  apps: [
    {
      name: 'backyard-tourney-api',
      cwd: '/home/ubuntu/backyard-tourney/backend',
      script: 'src/index.js',
      env: { NODE_ENV: 'production' },
    },
  ],
};
```

This references `backend/src/index.js`, which doesn't exist yet — add it now:

`backend/src/index.js`:

```js
const { app } = require('./app');
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Listening on ${port}`));
```

- [ ] **Step 4: Write `deploy/README.md`** documenting the manual deploy loop:

```markdown
# Deploying

One-time: run `provision.sh` on a fresh Lightsail Ubuntu instance, copy `nginx.conf`
into `/etc/nginx/sites-available/`, symlink it into `sites-enabled`, reload nginx,
then run `sudo certbot --nginx -d api.yourdomain.example`.

Copy `backend/.env.example` to `backend/.env` on the server and fill in the real
`DATABASE_URL` and `SESSION_SECRET`. Run `node src/db/migrate.js` once to create
the schema.

Every deploy:

    git pull
    cd backend && npm install --production
    pm2 startOrReload ../deploy/ecosystem.config.js
```

- [ ] **Step 5: Commit**

```bash
git add deploy backend/src/index.js
git commit -m "chore: Lightsail deployment scripts and PM2/nginx config"
```

---

## Plan Self-Review Notes

- **Spec coverage:** event creation/join (Task 5), team building (Task 6), round robin + single elim (Tasks 2/3/7), score self-report/confirm/dispute/override (Task 8), standings (Task 9), push on match-ready + confirmation-needed (Task 10), admin magic-link auth (Task 4), mobile app for both roles (Tasks 11-14), push registration + deep links + offline handling (Task 15), Lightsail deployment (Task 16) — every spec section maps to at least one task.
- **Byes**: covered by Task 3's generator and Task 7's insert (`bye: true` rows are auto-confirmed with `winner_team_id` set at insert time).
- **Type consistency checked**: `deviceSessionToken`/`playerId` from Task 5's join response are the exact names Task 14's `JoinEventScreen` and `PlayerMatchScreen` consume; `nextMatchLocalId`/`localId` from Tasks 2/3 match what Task 7's `startEvent` reads; `sendPushToPlayers(playerIds, title, body, data)` signature from Task 10 is the one Task 15 extends with the `eventId` data field.
