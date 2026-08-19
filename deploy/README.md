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
