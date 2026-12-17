#!/bin/sh
# Like a cloud server with SSL forced (rds.force_ssl, Azure require_secure_transport):
# TCP logins must use TLS; plain TCP is refused.
set -e
{
  echo "local   all all trust"
  echo "hostssl all all all scram-sha-256"
  echo "hostnossl all all all reject"
} > "$PGDATA/pg_hba.conf"
