# Private copies of provisional reviews

Use the existing calibration roster. Keep files in a private location outside
the checkout. No service, scheduled job, public export or decision is involved.
The database contains unencrypted text. Use a protected device and private
backups. Do not commit the files or log the review content.

Run from the repository root with Python 3 on a POSIX filesystem.

```sh
python3 -m scripts.curation.provisional_reviews "$HOME/CILE.sqlite" --import-json "$HOME/CILE_revisione_01-18.json"
python3 -m scripts.curation.provisional_reviews "$HOME/CILE.sqlite"
python3 -m scripts.curation.provisional_reviews "$HOME/CILE.sqlite" --export-json "$HOME/CILE_recovered.json"
```

Import a list of the supplied complete dossier records, one per candidate.
Keep the ID, title, packet hash, questions and metadata unchanged. Edit only
the intended records and import just those records when revising a subset.
An older differing record imported again becomes the next revision.
Checks include the four answers (S, N or ?), rationales, and the current
packet identity. The packet hash identifies public input, not full-text bytes.
Unchanged records add no revision. The writer verifies history, commits the
whole batch, closes, reopens and compares stored content. The digest chain
detects accidental edits, not removal of the latest revision or malicious
rewrites. Compare the database against a separately retained backup.

For local recovery, read the body column of drafts ordered by sequence.
For each candidate the largest revision is the most recently saved draft.
Keep it private. Reconcile changed source versions and candidate identities
manually. This copy cannot certify independence, admission, F3, F5 or approval.
