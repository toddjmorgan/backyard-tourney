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
