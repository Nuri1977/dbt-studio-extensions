#!/bin/bash
# Starts HBase standalone (with the Phoenix server jar in its lib), waits for
# its ZooKeeper, then the Phoenix Query Server (Avatica over HTTP, JSON) on
# 8765. The container stops when either process stops.
set -u
mkdir -p /data/hbase /data/tmp /data/zookeeper /data/logs
export HBASE_LOG_DIR=/data/logs
export HBASE_HEAPSIZE=${HBASE_HEAPSIZE:-768m}
export HBASE_OPTS="${HBASE_OPTS:-} -XX:+UseG1GC"
/opt/hbase/bin/hbase master start > /data/logs/hbase.out 2>&1 &
HBASE_PID=$!
for i in $(seq 1 120); do
  (echo > /dev/tcp/127.0.0.1/2181) 2>/dev/null && break
  sleep 1
done
# PQS 6.0.0 comes first on the class path (its Jetty 9.4.31 must win over the
# Jetty classes inside the embedded Phoenix 5.2 client). The embedded client
# leaves out logging and some Hadoop dependencies (log4j 1.x API, commons
# collections, the servlet API), so HBase's own jars come after it.
T=/opt/hbase/lib/client-facing-thirdparty
LOG4J=$T/log4j-1.2-api-2.17.2.jar:$T/log4j-api-2.17.2.jar:$T/log4j-core-2.17.2.jar
# The JDK 11+ flags HBase's own launcher adds, for the Phoenix client inside PQS.
JDK_FLAGS="-Dorg.apache.hbase.thirdparty.io.netty.tryReflectionSetAccessible=true --add-modules jdk.unsupported --add-opens java.base/java.io=ALL-UNNAMED --add-opens java.base/java.nio=ALL-UNNAMED --add-opens java.base/sun.nio.ch=ALL-UNNAMED --add-opens java.base/java.lang=ALL-UNNAMED --add-opens java.base/jdk.internal.ref=ALL-UNNAMED --add-opens java.base/java.lang.reflect=ALL-UNNAMED --add-opens java.base/java.util=ALL-UNNAMED --add-opens java.base/java.util.concurrent=ALL-UNNAMED --add-exports java.base/jdk.internal.misc=ALL-UNNAMED"
java -Xms128m -Xmx${PQS_HEAPSIZE:-384m} $JDK_FLAGS \
  -cp /opt/hbase/conf:/opt/pqs/phoenix-queryserver-6.0.0.jar:/opt/pqs/phoenix-client-embedded-hbase-2.5-5.2.1.jar:/opt/pqs/slf4j-simple-1.7.30.jar:$LOG4J:'/opt/hbase/lib/*' \
  -Dproc_phoenixserver org.apache.phoenix.queryserver.server.QueryServer > /data/logs/pqs.out 2>&1 &
PQS_PID=$!
tail -n +1 -F /data/logs/hbase.out /data/logs/pqs.out &
wait -n $HBASE_PID $PQS_PID
exit 1
