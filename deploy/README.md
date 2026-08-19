# Deploying

One-time: run `provision.sh` on a fresh Lightsail Ubuntu instance, copy `nginx.conf`
into `/etc/nginx/sites-available/`, symlink it into `sites-enabled`, reload nginx,
then run `sudo certbot --nginx -d api.yourdomain.example`.

Copy `backend/.env.example` to `backend/.env` on the server and fill in the real
`DATABASE_URL` and `SESSION_SECRET`. Run `node src/db/migrate.js` to create the
schema. Every statement in `schema.sql` is idempotent (`CREATE TABLE IF NOT
EXISTS`, `ADD COLUMN IF NOT EXISTS`), so re-running `migrate.js` after a future
schema change is safe against an already-migrated database — it does not need
to be run only once.

Every deploy:

    git pull
    cd backend && npm install --production
    pm2 startOrReload ../deploy/ecosystem.config.js

## Admin login tokens (v1 stopgap)

Admin login tokens are logged to the server console (not emailed) in v1 —
retrieve them via `pm2 logs backyard-tourney-api` after requesting a login
link. Wiring real email delivery (e.g. AWS SES) is a follow-up item.
