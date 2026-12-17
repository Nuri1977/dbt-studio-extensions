# Sourced by the image's entrypoint on the first start, as omm, while the
# temporary server runs. Makes one test user for each kind of openGauss
# login, all with the GS_PASSWORD password, and leaves password storage at
# openGauss's default (sha256, password_encryption_type = 2). The image
# itself sets 0 (md5) for its own user gaussdb.
#
#   studio         stored as sha256, pg_hba.conf sha256  -> AUTH_REQ_SHA256 (10)
#   studio_sm3     stored as sm3,    pg_hba.conf sm3     -> AUTH_REQ_SM3 (13)
#   studio_md5hba  stored as sha256, pg_hba.conf md5     -> AUTH_REQ_MD5_SHA256 (11)
#   studio_dbt     stored as md5 and sha256, md5         -> plain md5 (5), for psycopg2 (dbt)
#   gaussdb        the image's user, stored as md5       -> plain md5 (5)
og_sql() { gsql -v ON_ERROR_STOP=1 -d postgres -A -q -c "$1"; }
og_storage() { og_sql "ALTER SYSTEM SET password_encryption_type = $1"; sleep 2; }

og_storage 2
og_sql "CREATE USER studio PASSWORD '$GS_PASSWORD'"
og_sql "CREATE USER studio_md5hba PASSWORD '$GS_PASSWORD'"
og_storage 3
og_sql "CREATE USER studio_sm3 PASSWORD '$GS_PASSWORD'"
og_storage 1
og_sql "CREATE USER studio_dbt PASSWORD '$GS_PASSWORD'"
og_storage 2
og_sql "GRANT CREATE ON DATABASE postgres TO studio, studio_dbt"

# Before the image's "host all all 0.0.0.0/0 md5" line (the first match wins).
sed -i 's|^host all all 0.0.0.0/0 md5$|host all studio 0.0.0.0/0 sha256\nhost all studio_sm3 0.0.0.0/0 sm3\n&|' "$PGDATA/pg_hba.conf"
grep -q '^host all studio 0.0.0.0/0 sha256$' "$PGDATA/pg_hba.conf"
