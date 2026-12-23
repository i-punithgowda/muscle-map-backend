#!/bin/sh
# Apply any pending database migrations, then start the API.
set -e
node src/db/migrate.ts
exec node src/index.ts
