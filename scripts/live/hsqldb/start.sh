#!/bin/sh
# Seeds the two demo databases once (the user is made the admin when the
# database is created), then runs HyperSQL's WebServer (HTTP mode, port 80)
# in the background and its Server (HSQL protocol, port 9001) in front.
set -e
LIB=/opt/hsqldb/lib
U=${HSQLDB_USER:-SA}
P=${HSQLDB_PASSWORD:-studiolive}
mkdir -p /data
for db in demo web; do
  if [ ! -f "/data/$db.properties" ]; then
    { cat /opt/hsqldb/seed.sql; echo 'SHUTDOWN;'; } > /tmp/seed.sql
    # SqlTool takes a password only from an rc file.
    printf 'urlid seed\nurl jdbc:hsqldb:file:/data/%s;user=%s;password=%s\nusername %s\npassword %s\n' \
      "$db" "$U" "$P" "$U" "$P" > /tmp/sqltool.rc
    java -Xmx256m -cp "$LIB/hsqldb.jar:$LIB/sqltool.jar" org.hsqldb.cmdline.SqlTool \
      --rcFile=/tmp/sqltool.rc seed /tmp/seed.sql
    rm -f /tmp/seed.sql /tmp/sqltool.rc
  fi
done
java -Xmx256m -cp "$LIB/hsqldb.jar" org.hsqldb.server.WebServer \
  --address 0.0.0.0 --port 80 --database.0 file:/data/web --dbname.0 demo &
exec java ${JAVA_OPTS:--Xmx512m} -cp "$LIB/hsqldb.jar" org.hsqldb.server.Server \
  --address 0.0.0.0 --port 9001 --database.0 file:/data/demo --dbname.0 demo
