# Backup Plan — Small Factory ERP

## Principles

- **Low cost** — use Firebase built-in tools, no third-party services
- **Simple** — one-page procedure that anyone can follow
- **Covers the factory** — protect operational data (products, stock, orders, customers)

## What to Back Up

| Data | Location | Risk if lost |
|------|----------|-------------|
| Products, stock, orders, customers | Firestore (`elhamd-erp`) | Complete operational loss |
| User accounts | Firebase Authentication | Everyone locked out |
| Document files | GitHub repo (via document API) | Loss of attachments |
| Firestore rules + indexes | Local Git repo | Deployment config lost |
| Environment variables | Vercel dashboard | App won't connect to Firebase |

## Firestore Export Schedule

Firebase provides `gcloud firestore export` via the Cloud CLI. This is the primary backup mechanism.

| Frequency | Type | Retention | Storage |
|-----------|------|-----------|---------|
| **Daily** | Full Firestore export | 7 days | Cloud Storage (default bucket) |
| **Weekly** | Full Firestore export | 30 days | Cloud Storage (archive bucket) |
| **Monthly** | Full Firestore export | 12 months | Cloud Storage (coldline) |

### Setup (one time)

```bash
# Enable Cloud Storage if not already enabled
gcloud services enable storage.googleapis.com

# Create backup bucket
gsutil mb -l us-central1 gs://elhamd-erp-backups

# Set lifecycle policy (auto-delete backups after 7/30/365 days)
echo '{
  "lifecycle": {
    "rule": [
      { "action": { "type": "Delete" }, "condition": { "age": 7, "matchesPrefix": ["daily/"] }},
      { "action": { "type": "Delete" }, "condition": { "age": 30, "matchesPrefix": ["weekly/"] }},
      { "action": { "type": "Delete" }, "condition": { "age": 365, "matchesPrefix": ["monthly/"] }}
    ]
  }
}' > lifecycle.json
gsutil lifecycle set lifecycle.json gs://elhamd-erp-backups
```

### Backup Commands

**Daily backup** (run via cron / Cloud Scheduler):

```bash
gcloud firestore export gs://elhamd-erp-backups/daily/$(date +%Y-%m-%d) \
  --project=elhamd-erp
```

**Weekly backup** (run every Sunday):

```bash
gcloud firestore export gs://elhamd-erp-backups/weekly/$(date +%Y-%m-%d) \
  --project=elhamd-erp
```

**Monthly backup** (run 1st of month):

```bash
gcloud firestore export gs://elhamd-erp-backups/monthly/$(date +%Y-%m-%d) \
  --project=elhamd-erp
```

### Cloud Scheduler (free tier)

1. Go to Cloud Console → Cloud Scheduler
2. Create three jobs:
   - Daily: `0 2 * * *` (2 AM daily)
   - Weekly: `0 3 * * 0` (3 AM Sunday)
   - Monthly: `0 4 1 * *` (4 AM 1st of month)
3. Each triggers a Cloud Function or a custom script that runs the export command

**Alternative for zero cost**: One person runs the weekly command manually every Monday morning. For a small factory, this is acceptable.

## Authentication Backup

Firestore export does **not** include Firebase Authentication user accounts. Back up users separately:

### Option A: Export Auth users via Firebase CLI (recommended)

```bash
firebase auth:export users.csv --project elhamd-erp
```

Run monthly and store the CSV in the Cloud Storage bucket.

### Option B: Manual copy (simplest)

Keep a spreadsheet of all user emails + role assignments as a fallback. Re-create accounts by re-sending invitations.

## Document Storage Backup

If using the GitHub-based document API (`api/documents/`), the GitHub repo is the backup. For additional safety:

```bash
git clone https://github.com/OWNER/REPO.git docs-backup-$(date +%Y-%m-%d)
```

Or enable GitHub Dependabot/archival — not needed if the repo is already in GitHub.

## Recovery Procedure

### Scenario 1: Accidental data deletion (single document)

1. Go to Firebase Console → Firestore → Data
2. Click on the affected document
3. Use "Restore" from the document history (Firestore keeps 30-day history for small changes)

### Scenario 2: Large-scale data loss (collection or entire database)

1. **Stop all writes** — put the app in maintenance mode (Vercel environment variable `MAINTENANCE_MODE=true` → show maintenance page)
2. **Find the latest backup**:
   ```bash
   gsutil ls gs://elhamd-erp-backups/daily/ | sort | tail -1
   ```
3. **Restore to a new database** (Firestore imports create a new dataset; they do not overwrite):
   ```bash
   gcloud firestore import gs://elhamd-erp-backups/daily/2026-06-21 \
     --project=elhamd-erp
   ```
4. **If import to same project fails** — create a new Firebase project, import there, then use `firestore:copy` or manual re-creation to move data back
5. **Verify data** — check product count, recent orders, stock levels
6. **Remove maintenance mode**

### Scenario 3: Firestore rules accidentally deleted or misconfigured

1. Check `firestore.rules` into Git
2. Deploy: Firebase Console → Firestore → Rules → paste from `firestore.rules` → Publish
3. Or restore from Git: `git checkout firestore.rules`

### Scenario 4: Environment variables lost (Vercel redeploy fails)

1. Go to Vercel dashboard → Project Settings → Environment Variables
2. Re-enter the 6 Firebase variables + 3 GitHub variables from `.env.example`
3. Trigger redeploy

## Cost Estimates

| Item | Cost |
|------|------|
| Cloud Storage (backups, ~1 GB/month) | ~$0.02/month |
| Cloud Scheduler (3 jobs) | Free tier |
| Network egress (backup export) | ~$0.01/export |
| **Total** | **< $1/month** |

## Recommended Minimal Setup (Small Factory)

For a factory with 5-15 users:

1. **One person runs weekly backup command** every Monday morning (2 minutes)
2. **Keep `.env.example` updated** with any new env vars
3. **Commit `firestore.rules` and `firestore.indexes.json` to Git** (already done)
4. **Test a restore once per quarter** — verify the backup actually works
5. **Keep a printed copy of this recovery procedure** in the factory office

This costs $0/month and requires no cloud infrastructure beyond what's already in use.
