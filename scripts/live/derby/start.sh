#!/bin/sh
# Writes the built-in user, seeds the demo database once, then runs Derby's
# network server on 0.0.0.0:1527.
set -e
CP=/opt/derby/lib/derby.jar:/opt/derby/lib/derbyshared.jar:/opt/derby/lib/derbytools.jar:/opt/derby/lib/derbynet.jar
mkdir -p /data
if [ ! -f /data/derby.properties ]; then
  cp /opt/derby/derby.properties /data/derby.properties
  echo "derby.user.${DERBY_USER:-app}=${DERBY_PASSWORD:-studiolive}" >> /data/derby.properties
fi
if [ ! -d /data/demo ]; then
  sed "s/user=app;password=studiolive/user=${DERBY_USER:-app};password=${DERBY_PASSWORD:-studiolive}/" /opt/derby/seed.sql > /tmp/seed.sql
  java -Xmx256m -Dderby.system.home=/data -cp "$CP" org.apache.derby.tools.ij /tmp/seed.sql
  rm -f /tmp/seed.sql
fi
exec java ${JAVA_OPTS:--Xmx768m} -Dderby.system.home=/data -cp "$CP" \
  org.apache.derby.drda.NetworkServerControl start -h 0.0.0.0 -p 1527 -noSecurityManager
