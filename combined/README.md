# Cleaned data submissions

This directory contains cleaned-data submissions and is recursively audited by
the data pipeline. The retained `combined/cleaned session/cleaned_session.csv`
is byte-for-byte identical to
`backend/data/processed/session_status/cleaned_session.csv`. It is registered
for source tracking but is not copied into integrated data or used to duplicate
API records.

The source and integrated session-status rows match on race, session, event,
status, and elapsed time. The only observed differences are capitalization in
`session_folder` (606 rows) and the Spa-Francorchamps location label (25 rows).
Both originals are retained unchanged; see
`backend/data/DATA_QUALITY_REPORT.json` for the generated audit.

The existing `.venv/` directory is a local environment, not a dataset, and is
excluded from the recursive scan.
