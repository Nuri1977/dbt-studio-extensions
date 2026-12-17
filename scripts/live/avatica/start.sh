#!/bin/bash
# Seeds the HSQLDB database `demo` once, runs HSQLDB on 127.0.0.1:9001 inside
# the container, then four Avatica servers on it (see the Dockerfile).
set -e
A=/opt/avatica
CP=$A/lib/avatica-server.jar:$A/lib/hsqldb.jar
URL=jdbc:hsqldb:hsql://127.0.0.1:9001/demo
mkdir -p /data
[ -f /data/demo.script ] || cp $A/demo.script /data/demo.script
printf '%s: %s,users\n' "${AVATICA_HTTP_USER:-studio}" "${AVATICA_HTTP_PASSWORD:-studiopass}" > /tmp/users.properties

java ${HSQLDB_OPTS:--Xmx512m} -cp $A/lib/hsqldb.jar org.hsqldb.server.Server \
  --database.0 file:/data/demo --dbname.0 demo --address 127.0.0.1 --port 9001 &
i=0
until (exec 3<>/dev/tcp/127.0.0.1/9001) 2>/dev/null; do
  i=$((i + 1)); [ $i -gt 60 ] && { echo "HSQLDB did not start"; exit 1; }
  sleep 1
done

O=${AVATICA_OPTS:--Xmx384m}
java $O -cp "$CP" org.apache.calcite.avatica.standalone.StandaloneServer -u $URL -p 8765 -s JSON &
java $O -cp "$CP" org.apache.calcite.avatica.standalone.StandaloneServer -u $URL -p 8766 -s PROTOBUF &
java $O -cp "$A/classes:$CP" AuthServer $URL 8767 JSON BASIC /tmp/users.properties &
java $O -cp "$A/classes:$CP" AuthServer $URL 8768 PROTOBUF DIGEST /tmp/users.properties &
wait -n
echo "A server stopped; stopping the container"
exit 1
