# Deployment and operations runbook

Covers D3 U-09, U-28, U-33 and acceptance AC-14 (backup and restore). Status of each item is stated honestly at the end.

## 1. What runs where
| Piece | How |
|---|---|
| App | Docker image from the root `Dockerfile` (Next.js standalone, non-root user, health check on `/api/health`) |
| Database | PostgreSQL 17+ (managed service recommended). The app needs only `DATABASE_URL` |
| File storage | `STORAGE_DRIVER=s3` + `S3_*` (any S3-compatible bucket, private). Local disk (`local`) is for development only |
| Email | SMTP (`SMTP_URL`, `EMAIL_FROM`); sending failures never fail a request |
| Scheduler | Any cron/scheduler calling the reminder, invoice and notification-email endpoints in section 5 |

## 2. Environment variables
See `.env.example`. Required in production: `DATABASE_URL`, `BETTER_AUTH_SECRET` (32+ random chars), `BETTER_AUTH_URL`, `APP_URL` (both the public https URL), `CRON_SECRET` (16+ random chars; **cron endpoints are disabled while it is empty/short**), `STORAGE_DRIVER=s3` and the `S3_*` values, `SMTP_URL`, `EMAIL_FROM`. Never commit real values.

Generate secrets: `openssl rand -base64 48`.

## 3. First deployment
1. Provision PostgreSQL and the bucket (private; block public access).
2. Build: `docker build -t automora .`
3. Migrate: `docker build --target migrate -t automora-migrate . && docker run --rm -e DATABASE_URL=... automora-migrate`
4. Seed (once): the same image, `pnpm db:seed` with `SEED_ADMIN_EMAIL` set. It prints/emails a one-time Super Admin invitation link. If the link is lost or expires before anyone accepts it, run `pnpm db:admin-invite` (same image, same environment) to revoke it and get a new one; it refuses once a Super Admin exists.
5. Run: `docker run -d -p 3000:3000 --env-file prod.env automora` behind HTTPS (the app sends HSTS and a strict CSP).
6. Verify: `GET /api/health` returns `{"status":"ok"}`; open the invitation link and set the admin password; sign in.

## 4. Releases and rollback
- CI (`.github/workflows/ci.yml`) runs lint, typecheck, unit/integration tests, build, and the browser suite.
- Deploy order: **migrate first, then new app version**. Migrations are additive; never edit a merged migration.
- Rollback: redeploy the previous image. If a migration must be undone, restore from backup (section 6) or write a forward fix migration.

## 5. Scheduled jobs
| Endpoint | Schedule | Does |
|---|---|---|
| `GET /api/cron/reminders` | daily, early morning company time | task due-soon/overdue, project deadlines, invoice due/overdue |
| `GET /api/cron/invoice-due` | optional, daily | invoice reminders only |
| `GET /api/cron/notification-email` | every minute | sends queued task and project emails; retries SMTP failures after five minutes |

Call with `Authorization: Bearer $CRON_SECRET`. Response `200` = all good, `207` = some company/section failed (listed in the body and logged) — the next run retries automatically. Running twice never duplicates notifications (stable event keys).

Configure `SMTP_URL` and `EMAIL_FROM` with the production mail provider before enabling the email job. Invitation and password reset messages use the same SMTP transport. Use `pnpm mail:check recipient@your-domain.example` to verify that provider; the command requires an explicit recipient for non-local SMTP.

Example: `curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://app.example.com/api/cron/reminders`

## 6. Backup and restore (AC-14)
- **Backup:** `DATABASE_URL=... ./scripts/backup.sh /secure/backups` (custom-format dump; verifies the archive is readable). Schedule it at least daily and copy off-host. Also enable provider point-in-time recovery if available. Bucket versioning is recommended for uploaded files.
- **Restore drill:** `SOURCE_URL=... ADMIN_URL=postgres://.../postgres ./scripts/restore-check.sh backup.dump` restores into a throwaway database and compares the row count of every table with the source.
- **Real restore:** create an empty database, `pg_restore --no-owner --no-privileges --dbname=<new url> backup.dump`, point `DATABASE_URL` at it, run `/api/health`.
- **Targets (open business decision #10):** proposed RPO 24 h, RTO 4 h until the business decides.
- **Drill record:** 2026-11-13, local PostgreSQL 18, 122,589-byte dump of the seeded test database restored into a scratch database; every table's row count matched ("RESTORE OK"). A production-sized drill with the team is still to be done.

## 7. Monitoring and incident basics
- Uptime monitor on `/api/health` (503 = database unreachable).
- Application errors are logged to stdout with a reference digest shown to the user; ship container logs to your log service.
- **Security page** (Settings → Security, needs `audit.read`): failed sign-ins, blocked sign-ins (too many attempts), denied permissions and failed scheduled jobs, with 24-hour counts. Recorded automatically in `security_events` (append-only, never edited or erased). Repeated denials by the same person are logged once a minute. A cron endpoint that throws, or reports failed items (207), records a "Scheduled job failed" event. Check it daily, or after any alert from the uptime monitor. For push alerts, point your log service at the structured error lines and the cron scheduler at the 207/500 responses; the page is the in-app view, not a pager.
- Suspected account compromise: Settings → Employees → Suspend (revokes sessions), then reset the password. Audit trail: `activity_logs` (append-only).
- Security headers/CSP: `next.config.ts`. CSP allows inline scripts/styles because Next.js needs them; tightening to nonces is a future hardening item.

## 8. Honest status
| Item | Status |
|---|---|
| Dockerfile | Written following Next.js standalone output; **not built or run here (no Docker on the development machine)** |
| Staging deployment | Pipeline and stack written (section 9); **no server provisioned yet** (needs hosting decision, open decision #1) |
| Health check, headers, error pages | Implemented and exercised by the browser suite |
| Docker image, S3 driver | CI now builds the image, migrates a database, starts the container and runs the S3 driver against MinIO (`.github/workflows/ci.yml`). **Written and parsed here, not yet run: first CI run is the real check** |
| Monitoring | Security page and `security_events` implemented and tested; no external pager or error-reporting service (decision: built-in only) |
| Backup + restore | Scripts written and drilled locally (section 6) |
| Rate limiting | Login/reset rate limits are in-memory (per instance); use database storage before running several instances |

## 9. Production and staging stack (added)
Files: `docker-compose.prod.yml`, `deploy/Caddyfile`, `deploy/scheduler/*`, `deploy/backup/crontab`, `.env.production.example`, `.github/workflows/deploy.yml`.

| Piece | What it does |
|---|---|
| `proxy` (Caddy) | HTTPS with automatic Let's Encrypt certificates, reverse proxy to the app, hides `/api/cron/*` from the internet |
| `scheduler` | Calls `/api/cron/reminders` and `/api/cron/invoice-due` inside the private network every morning (`deploy/scheduler/crontab`); optional `CRON_PING_URL` heartbeat |
| `backup` | Nightly `scripts/backup.sh`: dump, verify, AES-256 encrypt (`BACKUP_PASSPHRASE`), SHA-256 file, off-site copy (`BACKUP_S3_URI`), prune files older than `BACKUP_RETENTION_DAYS` (default 14), optional ping URLs |
| `migrate` (profile `tools`) | One-off migration container; always run before starting a new app version |

Set up a server once: install Docker, copy `.env.production.example` to `.env.production` on the server and fill it in, then run the commands at the top of `docker-compose.prod.yml`.

**Automated deploys.** `deploy.yml` builds the app and migration images, pushes them to GitHub Container Registry, copies the compose files over SSH, migrates, starts the new version and waits for `/api/health`. `main` goes to the `staging` environment; production is a manual run that can require approvals. Repository secrets/vars per environment: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_PATH`, and variable `APP_DOMAIN`.

**Restore.** Encrypted backups restore with `BACKUP_PASSPHRASE=... scripts/restore-check.sh automora-<stamp>.dump.enc` (checks the SHA-256 first). CI job `restore-drill` runs migrate, an encrypted backup and this restore check on every push.

**Honest status of section 9:** written and reviewed here but **not run** (no Docker or server on the development machine). The first CI run, and the first deploy to a real staging server, are the real check. The passphrase must be stored off the server; without it backups cannot be restored.
