# Deploying MuscleMap

One Ubuntu server runs everything:

- **Backend** (this repo): Docker Compose with the API and PostgreSQL. The database files sit on the host in `~/muscle-map/data/postgres`, outside both repos.
- **Frontend** ([muscle-map-frontend](https://github.com/i-punithgowda/muscle-map-frontend)): a static build in `/var/www/muscle-map`, served by the host's nginx. nginx also forwards `/api` to the API on `127.0.0.1:4000`.
- **GitHub Actions** in each repo deploys on every push to `main`:
  - backend: type-check → `git pull` on the server → `docker compose up -d --build`, migrations run on start, then it waits for the API to be healthy;
  - frontend: lint + type-check + build → `git pull` on the server → upload the build to `/var/www/muscle-map`.

```
~/muscle-map/
├── backend/            clone of muscle-map-backend (+ .env, not in git)
├── frontend/           clone of muscle-map-frontend
└── data/postgres/      database files (Docker volume, never touched by deploys)
/var/www/muscle-map/    the built frontend nginx serves
```

## One-time server setup

Run these on the server as `ubuntu`.

### 1. Install Docker, nginx, git and rsync

```bash
sudo apt update && sudo apt install -y nginx git rsync curl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu     # then log out and back in so `docker` works without sudo
```

On a server with 1 GB of RAM or less, add swap so Docker builds don't run out of memory:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### 2. Clone both repos into `~/muscle-map`

The deploy jobs run `git fetch` and `git reset --hard` on the server, so both folders must be real clones. If `~/muscle-map/backend` and `frontend` are plain copies, move them aside first.

**Public repos:**

```bash
cd ~/muscle-map
git clone https://github.com/i-punithgowda/muscle-map-backend.git backend
git clone https://github.com/i-punithgowda/muscle-map-frontend.git frontend
```

**Private repos:** give the server a read-only deploy key for each repo. GitHub requires a different key per repo.

```bash
ssh-keygen -t ed25519 -N '' -f ~/.ssh/mm_backend  -C muscle-map-backend
ssh-keygen -t ed25519 -N '' -f ~/.ssh/mm_frontend -C muscle-map-frontend
cat >> ~/.ssh/config <<'EOF'
Host github-backend
  HostName github.com
  IdentityFile ~/.ssh/mm_backend
  IdentitiesOnly yes
Host github-frontend
  HostName github.com
  IdentityFile ~/.ssh/mm_frontend
  IdentitiesOnly yes
EOF
cat ~/.ssh/mm_backend.pub ~/.ssh/mm_frontend.pub
```

Add each `.pub` to its repo under **Settings → Deploy keys** (read-only). Then clone:

```bash
cd ~/muscle-map
git clone git@github-backend:i-punithgowda/muscle-map-backend.git backend
git clone git@github-frontend:i-punithgowda/muscle-map-frontend.git frontend
```

### 3. Configure and start the backend

```bash
cd ~/muscle-map/backend
cp .env.production.example .env
nano .env    # set POSTGRES_PASSWORD (e.g. `openssl rand -hex 24`), ADMIN_EMAIL, …
docker compose up -d --build
docker compose ps                  # both should become "healthy"
curl http://127.0.0.1:4000/api/health
```

The first start creates the database and runs every migration.

### 4. Serve the frontend with nginx

```bash
sudo mkdir -p /var/www/muscle-map && sudo chown ubuntu:ubuntu /var/www/muscle-map
sudo cp ~/muscle-map/frontend/deploy/nginx/muscle-map.conf /etc/nginx/sites-available/muscle-map
sudo ln -sf /etc/nginx/sites-available/muscle-map /etc/nginx/sites-enabled/muscle-map
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

The site is empty until the frontend workflow runs once (step 6).

In the **Lightsail console → Networking**, allow HTTP (80) and HTTPS (443).

### 5. Let GitHub Actions log in to the server

On your own computer, create a key used only for deploys:

```bash
ssh-keygen -t ed25519 -N '' -f musclemap_deploy -C github-actions-deploy
```

- Append `musclemap_deploy.pub` to `~/.ssh/authorized_keys` on the server.
- In **both** repos, under **Settings → Secrets and variables → Actions**, add these secrets:

| Secret | Value |
|---|---|
| `EC2_HOST` | the server's public (static) IP or hostname |
| `EC2_USER` | `ubuntu` |
| `EC2_SSH_KEY` | the full contents of `musclemap_deploy` (the private key) |
| `SSH_KNOWN_HOSTS` | recommended: output of `ssh-keyscan <server-ip>`; pins the server's identity |

SSH is expected on port 22 (set in the workflows).

- Optional repository **variables**: `APP_DIR` (default `/home/ubuntu/muscle-map`) and `WEB_ROOT` (default `/var/www/muscle-map`).
- Delete the local `musclemap_deploy` files once they're saved in GitHub.

### 6. Deploy

Push to `main`, or open **Actions → Deploy … → Run workflow**, in each repo. Open `http://<server-ip>/` and sign up with `ADMIN_EMAIL` first: that account becomes the admin.

## HTTPS (recommended)

Point a domain at the server, set `server_name` in `/etc/nginx/sites-available/muscle-map`, then:

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d musclemap.example.com
```

Then in `~/muscle-map/backend/.env` set `COOKIE_SECURE=true` and run `docker compose up -d`. For Google sign-in, add `https://musclemap.example.com` to the OAuth client's Authorised JavaScript origins and set `GOOGLE_CLIENT_ID` in the same file.

## Day-to-day

| Task | Command (in `~/muscle-map/backend`) |
|---|---|
| Logs | `docker compose logs -f api` |
| Restart | `docker compose restart api` |
| Database shell | `docker compose exec db psql -U musclemap musclemap` |
| Backup | `docker compose exec -T db pg_dump -U musclemap musclemap \| gzip > ~/musclemap-$(date +%F).sql.gz` |
| Restore into an empty database | `gunzip -c backup.sql.gz \| docker compose exec -T db psql -U musclemap musclemap` |
| Change settings | edit `.env`, then `docker compose up -d` |

To move existing data from another PostgreSQL to the server: `pg_dump` it there (`pg_dump "$DATABASE_URL" | gzip > musclemap.sql.gz`), copy the file over, then use the restore command above *before* signing up on the server.

Deploys never touch `.env` or `~/muscle-map/data`. Don't run `git clean` in the clones, and don't delete `data/` unless you mean to wipe the database.
