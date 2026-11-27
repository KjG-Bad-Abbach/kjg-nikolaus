# Development guidelines

## Use SQLite for development verification

Use the existing disposable SQLite infrastructure for development tests, including schema-transition and restart checks.
Do not require a local PostgreSQL installation for these checks.
Defer PostgreSQL-specific schema preservation to rollout verification; report it as unverified rather than treating SQLite results as PostgreSQL evidence.
See the [database verification guide](backend/database/README.md) for the existing test commands and preservation requirements.
