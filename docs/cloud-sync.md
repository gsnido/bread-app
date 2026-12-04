# Bread log: cloud sync on your own VPS

This guide adds a login and cloud copy to Bread log. The app stays
offline-first: every edit is saved on the phone straight away and is also noted
in a local "outbox". When there is a connection, the app sends the outbox to
your server and downloads anything changed on your other devices.


## How it fits together

```
 Phone / laptop (GitHub Pages app)            Your VPS
 ┌──────────────────────────────┐   HTTPS    ┌────────────────────────────────┐
 │ IndexedDB (Dexie)            │ ─────────► │ Apache :443  (Let's Encrypt)   │
 │  + outbox of local changes   │            │   └─► bread-api 127.0.0.1:8787 │
 │ sync: push → pull → photos   │ ◄───────── │        SQLite + photo files    │
 └──────────────────────────────┘            └────────────────────────────────┘
```

| Part | What it does |
|---|---|
| `server/server.mjs` | Small Node API (Hono + SQLite). Handles login, `push`, `pull`, and photo upload/download. |
| `server/cli.mjs` | Run on the VPS to add users, change passwords, and log out lost devices. There is no public sign-up. |
| `src/sync/outbox.ts` | A Dexie middleware that records every local write, including deletes, without changing `db.ts` logic. |
| `src/sync/sync.ts` | Login/logout and the sync loop. Syncs on start-up, 3 s after an edit, when the network returns, when the app is reopened, and every minute while it is open. |
| `src/pages/AccountPage.tsx` | New Account tab: log in, see sync status, sync now, log out. |

Security in short: passwords are hashed with scrypt, and each device gets its
own random token. Only a hash of the token is stored on the server. Tokens
don't expire on their own, because a phone can be offline for a long time, but
you can revoke them from the VPS. Five failed logins block that IP for 10
minutes. The API only listens on localhost; Apache is the only thing exposed to
the internet. Only your GitHub Pages address is allowed to call it from a
browser (CORS).

---

## Step 1: DNS record for the API

Keep the existing `@` record for your domain (e.g., example.com). Add one more:

| Type | Name | Data | TTL |
|---|---|---|---|
| A | `bread-api` | `XXX.XXX.XXX.XXX` | 1 hour |

Check from your laptop: `dig +short bread-api.example.com` should print the IP above `XXX.XXX.XXX.XXX`.

## Step 2: Prepare the VPS

These commands assume Debian-like dist.

```bash
sudo apt update && sudo apt upgrade -y

# Firewall: SSH, plus HTTP/HTTPS for Apache (port 80 is needed for the certificate)
# (skip if ufw is already set up for your website)
sudo apt install -y ufw
sudo ufw allow OpenSSH
sudo ufw allow 'Apache Full'   # = ports 80 and 443
sudo ufw enable

# A system user with no login shell, which runs the API
sudo useradd --system --no-create-home --shell /usr/sbin/nologin bread
```

## Step 3: Install Node, sqlite3 and certbot

Apache should already serve example.com, so it will also serve the API. No
Caddy or nginx is needed.

```bash
# Node.js 24 LTS
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs git sqlite3
node -v

# Certbot with the Apache plugin (skip what `certbot plugins` already lists)
sudo apt install -y certbot python3-certbot-apache
```

## Step 4: Get the server code to the VPS

The repo is public, and the server code contains no secrets, so a plain clone
should be fine.

```bash
sudo git clone https://github.com/gsnido/bread-app.git /opt/bread-app
cd /opt/bread-app/server
sudo npm ci --omit=dev
```

`better-sqlite3` uses a ready-made binary for common Linux and Node versions.
If `npm ci` tries to compile and fails, run `sudo apt install -y
build-essential python3` and try again.


## Step 5: Run it as a service

```bash
sudo cp /opt/bread-app/server/deploy/bread-api.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now bread-api
systemctl status bread-api        # should say "active (running)"
curl http://127.0.0.1:8787/api/health   # {"ok":true}
```

The service runs as `bread`. It can only write to `/var/lib/bread-api`, where
the database `bread.sqlite` and the `blobs/` photo folder live; systemd creates
that folder for you. Logs: `journalctl -u bread-api -f`.

## Step 6: Create your user

```bash
cd /opt/bread-app/server
sudo -u bread DATA_DIR=/var/lib/bread-api node cli.mjs adduser baker01
# asks for the password twice (at least 10 characters)
```

You can add family members the same way. Each user has a completely separate
set of recipes.

## Step 7: HTTPS with Apache

Your existing example.com site is not touched; this adds a second virtual host
for the new name.

Turn on Apache's proxy modules:

```bash
sudo a2enmod proxy proxy_http
```

Create `/etc/apache2/sites-available/bread-api.conf` (`sudo nano /etc/apache2/sites-available/bread-api.conf`):

```apache
<VirtualHost *:80>
    ServerName bread-api.example.com

    # Pass everything to the API, which listens only on this machine.
    ProxyPreserveHost On
    ProxyPass        / http://127.0.0.1:8787/
    ProxyPassReverse / http://127.0.0.1:8787/

    # Room for photo uploads (20 MB).
    LimitRequestBody 20971520

    ErrorLog ${APACHE_LOG_DIR}/bread-api-error.log
    CustomLog ${APACHE_LOG_DIR}/bread-api-access.log combined
</VirtualHost>
```

Enable it, check, reload, then get a certificate:

```bash
sudo a2ensite bread-api
sudo apache2ctl configtest          # should say "Syntax OK"
sudo systemctl reload apache2
sudo certbot --apache -d bread-api.example.com
```

Certbot creates `bread-api-le-ssl.conf` with the HTTPS version, adds a redirect
from HTTP to HTTPS, and renews the certificate automatically (`systemctl
list-timers | grep certbot` shows the timer).

Apache adds the visitor's IP to the `X-Forwarded-For` header by itself; the
server uses that for the failed-login limit, so nothing more is needed.

## Step 8: Test from your laptop

```bash
API=https://bread-api.example.com
curl $API/api/health
# {"ok":true}

curl -s -X POST $API/api/login -H 'Content-Type: application/json' \
  -d '{"username":"baker01","password":"YOUR-PASSWORD"}'
# {"token":"…","username":"baker01"}
```

That test token shows up as a device. Clear it afterwards on the VPS (always
from the `server` folder, as the `bread` user, with `DATA_DIR` set):

```bash
cd /opt/bread-app/server
sudo -u bread DATA_DIR=/var/lib/bread-api node cli.mjs logout-all baker01
```

Logging in from the app gives each device a new token.

## Step 9: Point the app at the server

Note that the app is served from GitHub Pages, so it needs to know the API address at build time.

1. Edit `.env.production` so it reads `VITE_API_URL=https://bread-api.example.com` (no trailing slash). This address is public by nature, so committing it is fine.
2. If you want to test locally first, run `VITE_API_URL=https://bread-api.example.com npm run dev`. `http://localhost:5173` is already allowed by the server.
3. Commit and push. GitHub Actions builds and publishes the site as usual (this needs to happen in the `main` branch).
4. The installed app shows its usual "new version" prompt; tap it.

The update doesn't change anything until you log in: without a login, the app behaves exactly as before.

## Step 10: First login on each device

1. Download a JSON backup first from Backup → Download backup. This is your safety net.
2. Open Account, then log in.
3. Everything already on that device is uploaded and then merged with whatever is on the server. IDs are UUIDs, so data from two devices combines without clashes.
4. Repeat on the phone. After a minute, both devices should show the same recipes and bakes.

Offline behaviour: edit as usual. The Account tab shows "N changes waiting to
upload" and empties when the phone is back online and the app is open.

## Step 11: Nightly backups on the VPS

```bash
sudo cp /opt/bread-app/server/deploy/backup.sh /etc/cron.daily/bread-api-backup
sudo chmod +x /etc/cron.daily/bread-api-backup
sudo /etc/cron.daily/bread-api-backup && ls -lh /var/backups/bread-api
```

This keeps 14 days of database snapshots, taken safely while the server runs,
plus photo archives. Copy `/var/backups/bread-api` off the VPS now and then,
for example with `rsync` to your laptop. The JSON backup in the app still works
too.

---

## Everyday maintenance

| Task | Command (in `/opt/bread-app/server`) |
|---|---|
| Update the server | `sudo git pull && sudo npm ci --omit=dev && sudo systemctl restart bread-api` |
| List users and devices | `sudo -u bread DATA_DIR=/var/lib/bread-api node cli.mjs list` |
| Change a password (logs out all devices) | `sudo -u bread DATA_DIR=/var/lib/bread-api node cli.mjs passwd baker01` |
| Lost phone: revoke all devices | `sudo -u bread DATA_DIR=/var/lib/bread-api node cli.mjs logout-all baker01` |
| Watch logs | `journalctl -u bread-api -f` |

## Things to know

- Conflicts: if two devices edit the same recipe or bake while both are offline, whichever syncs last wins for that record. Different records never conflict, and a device's own unsent edit is never overwritten by a download. For one baker with a phone and a laptop this rarely matters.
- Phones only sync while the app is open, because iOS and Android don't let installed web apps sync in the background. Opening the app is enough.
- Deleting is synced: a bake deleted on the phone disappears from the laptop too. Recipe "delete" remains a soft delete, as before.
- Log out keeps the data on the device. "Log out and remove data here" wipes only that device; the server copy stays.
- The login token is kept in the browser's storage. If someone gets hold of an unlocked device, revoke it with `logout-all`.
- Photos: thumbnails travel with the photo record. Full-size images are uploaded as separate files (up to 15 MB each) and downloaded to other devices after the records arrive.
