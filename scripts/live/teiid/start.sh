#!/bin/sh
# Starts the Teiid server of the `teiid/teiid` image with what the live
# tests need: an application user, an H2 data source with the demo tables
# (init.sql) and the demo VDB "studio" (studio-vdb.xml). Safe to run again
# on a restarted container.
set -e
H="$JBOSS_HOME"
USER_NAME="${TEIID_USER:-studio}"
USER_PASSWORD="${TEIID_PASSWORD:-studiolive}"
if ! grep -q "^${USER_NAME}=" "$H/standalone/configuration/application-users.properties"; then
  "$H/bin/add-user.sh" -a -s -u "$USER_NAME" -p "$USER_PASSWORD" -g user
fi
if ! grep -q 'java:/StudioH2' "$H/standalone/configuration/standalone-teiid.xml"; then
  "$H/bin/jboss-cli.sh" --file=/opt/jboss/studio/datasource.cli
fi
cp /opt/jboss/studio/studio-vdb.xml "$H/standalone/deployments/studio-vdb.xml"
exec "$H/bin/standalone.sh" -c standalone-teiid.xml -b 0.0.0.0 -bmanagement 127.0.0.1
