---
description: Standing workspace rules for n8n-kalibrasi — auto-update ARCHITECTURE_STATUS.md and commit+push to GitHub after technical changes or architecture plans.
---

# Workspace Rules — `n8n-kalibrasi`

1. **Mandatory Living Architecture Status Update:**
   Every time you finish executing a technical change (code, n8n workflow, Chrome extension, database schema, scripts) OR finish designing/updating an architecture plan, you **MUST** update `docs/ARCHITECTURE_STATUS.md` (keeping the project dossier structure: Live Components, Architecture Plan, Tech Stack, Database/API Specs, and Chronological Change Log).
2. **Automatic Git Commit & Push:**
   Immediately after updating `docs/ARCHITECTURE_STATUS.md`, stage the relevant project files, create a concise commit, and push to `origin main` (`https://github.com/bbyhartanto/kalibrasi.git`).
3. **Credential Safety (Non-Negotiable):**
   - **NEVER** stage, commit, or delete local Google Service Account key files (`scenic-flux-*.json`, `*service-account*.json`, `.env`). Always verify `git status --short` before committing.
   - Do not modify the user's global GitHub credentials (`credential.https://github.com.useHttpPath true` is configured locally for `bbyhartanto`).
