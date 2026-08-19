# Backyard Tourney

A mobile app (iOS + Android) and backend for organizing informal tournaments — cornhole, euchre, volleyball, basketball, whatever — for a group of friends and family. An admin creates an event, players join with a code (no account needed), the app generates a bracket, tracks scores, and pushes a notification when a player's match is up.

## Structure

- **`backend/`** — Node/Express + Postgres API (auth, events, teams, brackets, scoring, push notifications)
- **`mobile/`** — React Native (Expo) app for iOS + Android, admin and player flows
- **`deploy/`** — Lightsail provisioning script, nginx config, PM2 config, and deploy notes
- **`docs/superpowers/specs/`** — the design spec this app was built from
- **`docs/superpowers/plans/`** — the implementation plan (16 tasks, task-by-task)

## Running locally

You'll need Postgres running locally (see `backend/.env.example` for the expected connection string), and Node.js.

### Backend

```bash
cd backend
npm install
cp .env.example .env      # adjust DATABASE_URL/SESSION_SECRET if needed
node src/db/migrate.js    # creates the schema (safe to re-run)
npm test                  # run the test suite
node src/index.js         # start the API on :3000
```

Admin login uses a magic link. In this v1, the link's token isn't emailed — it's logged to the server console (see `deploy/README.md`), so during local development, look for a `[magic-link] Login token for ...` line in the backend's stdout after requesting a link.

### Mobile

```bash
cd mobile
npm install
npm test    # run the test suite
npx expo start
```

Set `EXPO_PUBLIC_API_BASE_URL` (see `mobile/src/api/client.js`) to point the app at your running backend, e.g. `http://localhost:3000/api/v1` for a simulator, or your machine's LAN IP for a physical device. Push notifications need a real EAS project id — see `mobile/README.md`.

## Deploying

See `deploy/README.md` for provisioning a single AWS Lightsail instance and the deploy loop.

## Known limitations (v1)

- **No session persistence.** Neither players nor admins can recover their place if the app restarts mid-event — there's currently no way for a re-logged-in admin to get back to a tournament already in progress, and a killed player app requires rejoining (losing team assignment/history). This needs a dedicated pass (on-device storage, an event-list screen, a listing endpoint).
- **Admin login tokens are logged, not emailed.** Wiring real email delivery (e.g. AWS SES) is a follow-up item.
- Two tournament formats only (round robin, single elimination) — no double elimination or pool play.
- Generic scoring only — no sport-specific rule engines.
