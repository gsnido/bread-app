#!/bin/sh
# /etc/cron.daily/bread-api-backup — nightly copy of the database and photos, kept 14 days.
set -eu
DEST=/var/backups/bread-api
mkdir -p "$DEST"
STAMP=$(date +%F)
sqlite3 /var/lib/bread-api/bread.sqlite ".backup '$DEST/bread-$STAMP.sqlite'"
tar -czf "$DEST/blobs-$STAMP.tar.gz" -C /var/lib/bread-api blobs
find "$DEST" -type f -mtime +14 -delete
