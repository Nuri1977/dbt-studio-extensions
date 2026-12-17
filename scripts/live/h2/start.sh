#!/bin/sh
# Seeds the demo database once, then runs H2's TCP and PostgreSQL servers.
# The PostgreSQL server opens every database with MODE=PostgreSQL,
# DATABASE_TO_LOWER=TRUE and DEFAULT_NULL_ORDERING=HIGH; a database made
# with other settings cannot be opened through it, so the seed uses them too.
set -e
JAR=/opt/h2/h2.jar
if [ ! -f /data/demo.mv.db ]; then
  java -Xmx256m -cp "$JAR" org.h2.tools.RunScript -url "jdbc:h2:/data/demo;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH" \
    -user "${H2_USER:-sa}" -password "${H2_PASSWORD:-studiolive}" -script /opt/h2/seed.sql
fi
exec java ${JAVA_OPTS:--Xmx768m} -Duser.home=/data -cp "$JAR" org.h2.tools.Server \
  -tcp -tcpAllowOthers -tcpPort 9092 \
  -pg -pgAllowOthers -pgPort 5435 \
  -ifNotExists -baseDir /data
