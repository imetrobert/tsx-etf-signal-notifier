# If something breaks (read this first, then fix only what it names)

0. **An email from GitHub says "Run failed":** open https://raw.githubusercontent.com/imetrobert/tsx-etf-signal-notifier/main/docs/LAST-RED-RUN.md (the error lines, saved automatically) and https://raw.githubusercontent.com/imetrobert/aiwithrobert-root/main/docs/WORKFLOW-ERRORS.md, then follow only the row for this repo and workflow.
1. **A red check or an email from GitHub:** Actions tab, open the failed run, read the last 20 lines of the red step. "Pages build and deployment" red once: re-run the job (usually a transient GitHub error).
2. **A pull request (for example from Dependabot) has a red "PR build check" or "Checks":** do not merge it; open the red step and fix or close the PR.
3. **No alert emails or stale signals:** `RUNBOOK.md` "No alert emails / signals look stale"; the weekday job is `daily-signals.yml`. Alerts dedupe through `etf_signal_state`: never remove that.
4. **Site blank or not updating:** `RUNBOOK.md` "Site blank or not updating" (Pages source must be GitHub Actions).
5. **Schema change:** `supabase/schema.sql` must stay idempotent; it applies itself on push (`apply-schema.yml`). A red run there means the SQL failed: read the error, fix the file.
