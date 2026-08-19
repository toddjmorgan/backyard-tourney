# Backyard Tourney — Design Spec

**Date:** 2026-08-18
**Status:** Approved for planning

## Summary

A mobile app (iOS + Android, React Native/Expo) plus a lightweight backend that
lets someone organize an informal tournament — cornhole, euchre, volleyball,
basketball, whatever — for a group of friends/family. An admin creates an
event, players join with a code (no account needed), the app generates a
bracket, tracks scores, and pushes a notification to players when their match
is up.

Origin: the idea came from a sister-in-law trying to organize a cornhole
tournament for a backyard party and needing something better than a paper
bracket.

## Goals / Non-goals (v1)

**Goals:**
- Organizer creates an event, players join by code, no player accounts.
- Two tournament formats: round robin and single elimination.
- Generic scoring (works for any sport) — not sport-specific rule engines.
- Players self-report scores; opposing team confirms; admin can override/resolve disputes.
- Push notification when a player's match is ready.
- Runs on the cheapest reasonable AWS setup.

**Explicitly out of scope for v1** (candidates for later versions):
- Multi-tenant signup-your-own-organization product — this is built for a
  personal/small-circle scale, not a public SaaS.
- Double elimination, pool play, seeded brackets.
- Sport-specific scoring rules (sets, hands, innings, etc.).
- Real-time (WebSocket) live updates — polling/pull-to-refresh only.
- Offline queueing of actions — graceful degradation (cached state + retry)
  only.
- Player accounts / cross-event history.
- Team self-pairing — admin builds teams manually for v1.

## Architecture

```
┌─────────────────┐         ┌──────────────────────────────┐
│  RN + Expo app   │ HTTPS  │  Lightsail instance (Node)     │
│  (iOS/Android)   │◄──────►│  Express API + Postgres        │
└─────────────────┘  REST   │  nginx (TLS) → PM2 → node      │
        ▲                    └──────────────────────────────┘
        │ push                          │
        │                               ▼
┌─────────────────┐         ┌──────────────────────────────┐
│ Expo Push Service│◄────────│ server sends push on:         │
│ (→ APNs/FCM)     │         │  - "you're up" (match ready)  │
└─────────────────┘         │  - score submitted, needs conf.│
                             └──────────────────────────────┘
```

Two roles in one app: **Admin** (magic-link auth, creates/manages events) and
**Player** (no account — joins via event code + name, gets a device-bound
session token).

All client-server communication is REST + polling. No WebSockets. Push
notifications are the one real-time channel, fired server-side when a match
becomes ready or a score needs confirming.

### Why this architecture (approaches considered)

- **Chosen: single Lightsail instance, monolith.** ~$5/mo flat, one thing to
  patch/back up, no separate managed DB cost. Fits personal/small-circle
  scale and the "polling not sockets" model.
- **Rejected: managed PaaS (Elastic Beanstalk/App Runner + RDS).** More
  AWS-native and easier to scale later, but RDS alone runs ~$15-30/mo even at
  the smallest tier — cost with no benefit at this scale.
- **Rejected: serverless (Lambda + API Gateway + DynamoDB).** Scales to zero
  cost when idle, but DynamoDB's non-relational modeling is awkward for
  bracket/standings data, and cold starts + more AWS glue code aren't worth it
  for a solo side project with small, bursty (weekend) traffic.

## Data model

| Table | Key fields |
|---|---|
| `admins` | id, email, created_at |
| `magic_link_tokens` | admin_id/email, token_hash, expires_at, used_at |
| `events` | id, admin_id, name, sport_label (free text, e.g. "Cornhole"), format (`round_robin` \| `single_elim`), join_code, win_condition_label (free text, display only — not enforced), status (`draft`/`active`/`completed`) |
| `teams` | id, event_id, name |
| `players` | id, event_id, team_id, name, device_session_token, expo_push_token |
| `matches` | id, event_id, round_number, team_a_id, team_b_id, team_a_score, team_b_score, status (`pending`/`awaiting_confirmation`/`confirmed`/`disputed`), reported_by_team_id, winner_team_id, next_match_id, bye (bool) |

Notes:

- **Players have no login.** Joining an event issues a `device_session_token`
  stored on-device, scoped to that event+player, used to authorize
  self-reporting scores.
- **Bracket linkage**: single elimination matches optionally point to
  `next_match_id` — the match the winner advances into. Round robin has no
  linkage; all team-pair matches are generated up front.
- **Score state machine**: `pending` → a team reports → `awaiting_confirmation`
  → other team confirms → `confirmed` (or disputes → `disputed`, surfaced to
  the admin to override). Confirming triggers advancing the winner into
  `next_match_id` (single elim) and firing the "you're up" push to that
  match's teams once both slots are filled.
- **Byes** for non-power-of-2 team counts in single elim: matches with
  `team_b_id = null`, `bye = true`, auto-confirmed with the lone team as
  winner.

## Core flows

- **Event creation**: Admin logs in (magic link) → creates event (name, sport
  label, format, win condition label) → gets a short join code (e.g.
  `CORN-4821`).
- **Joining**: Player enters join code + name → server creates a `players`
  row, returns a `device_session_token`, registers the Expo push token.
- **Team building**: Admin sees joined players and manually groups them into
  teams before starting.
- **Starting**: Admin taps "Start" → server generates all matches for the
  chosen format (round robin: every team pair once; single elim: seeded
  bracket with byes as needed) → event status becomes `active`.
- **Playing a match**: once a match's both teams are set, both teams' players
  get a push ("You're up! Court 2 vs. The Bean Bandits" — court/station is a
  free-text field the admin can optionally set per match).
- **Reporting a score**: either team enters both scores → match goes to
  `awaiting_confirmation`, other team gets a push to confirm. They confirm
  (winner advances / standings update) or dispute (pings the admin to
  resolve).
- **Standings**: round robin standings (win/loss, point differential
  tiebreak) are computed from confirmed matches on read — no separate table.

### API surface (REST, under `/api/v1`)

`POST /events`, `GET /events/:id`, `POST /events/:id/join`,
`POST /events/:id/teams`, `POST /events/:id/start`, `GET /events/:id/bracket`,
`POST /matches/:id/report`, `POST /matches/:id/confirm`,
`POST /matches/:id/dispute`, `POST /admin/matches/:id/override`.

## Mobile app structure

Single Expo/React Native codebase, role-based navigation:

- **Entry screen**: "Create Event" (→ magic link email) or "Join Event"
  (→ code + name).
- **Admin stack**: Event list → Event detail (joined players, team builder,
  Start button) → live Bracket/Standings view → Match detail
  (override/dispute resolution).
- **Player stack**: single "My Event" screen — their team, current/next match
  (opponent + status), "Report Score" action when it's their match, read-only
  bracket/standings tab.
- **Push handling**: Expo push token registered on join (players) and on
  login (admins, for dispute alerts). Tapping a notification deep-links to
  the relevant match screen.
- **Networking**: thin fetch wrapper attaching the device session token
  (players) or auth token (admins). Polling on bracket/match screens via
  fetch-on-focus + interval refetch (~8-10s while active, paused in
  background) — no custom real-time layer.
- **State**: mostly server-driven (fetch-on-focus + pull-to-refresh) rather
  than a heavy client store — no Redux/Zustand needed at this scope.
- **Offline handling**: graceful degradation only. Cached last-known data is
  shown with a clear "offline, retrying" state; actions taken with no
  connection fail with a retry button. No offline queueing/sync in v1.

## Deployment / ops

- **Server**: one Lightsail instance (smallest tier, ~$5/mo). Node app under
  PM2 (auto-restart on crash/reboot); nginx in front for TLS (Let's Encrypt /
  certbot) and reverse proxy.
- **Database**: Postgres on the same instance. `pg_dump` + Lightsail snapshots
  cover backups. A separate RDS instance would add cost with no benefit at
  this scale.
- **Email** (magic links): AWS SES — trivial cost at this volume.
- **Push**: Expo's push service — free, no AWS SNS needed.
- **Deploys**: `git pull` + `pm2 restart` on the box, optionally via a small
  GitHub Actions workflow that SSHes in and does the same.
- **Domain/TLS**: a cheap domain (or subdomain) pointed at the Lightsail
  static IP; certbot auto-renews.

Rough total cost: **~$5-7/month** plus a few cents for domain/email.

## Testing strategy

- **Bracket/scoring engine** (highest risk — round robin pairing, single-elim
  seeding/byes/advancement): thorough unit tests, including odd team counts,
  byes, and the full advancement chain. A bug here means a broken tournament
  mid-event.
- **API**: integration tests against a real local Postgres (not mocked) for
  the core flows — join, team assignment, start event, report/confirm/
  dispute, admin override.
- **Mobile app**: lighter touch — component tests for score-report and
  bracket views; no heavy E2E suite for v1. Manual testing on a real device
  before each event is the practical safety net.
- **Push notifications**: hard to unit test meaningfully (hits Expo's real
  service) — verified via manual smoke test rather than automated tests.
