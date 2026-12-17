# HyperSQL (HSQLDB) 2.7.4 for the live tests of the HyperSQL extension: the
# Server (HSQL protocol) on 0.0.0.0:9001 and a WebServer (HTTP mode) on
# 0.0.0.0:80, each with its own database under /data, both with the alias
# demo and the admin user HSQLDB_USER / HSQLDB_PASSWORD (SA / studiolive).
# start.sh seeds both once (schema STUDIO_DEMO: CARRIERS, FLIGHTS and the
# view DELAYED_FLIGHTS, from seed.sql) with SqlTool, HyperSQL's own SQL
# command-line tool. The jars come from Maven Central (BSD-style HSQLDB
# licence); their SHA-1 there are checked below, and ADD pins the SHA-256.
FROM mirror.gcr.io/eclipse-temurin:17-jre
ARG M=https://repo1.maven.org/maven2/org/hsqldb
ADD --checksum=sha256:5fab2bb4384ac06b762638c8fa2740c944b8d080e4796c0c6c2af8b90dd4e5ad $M/hsqldb/2.7.4/hsqldb-2.7.4.jar /opt/hsqldb/lib/hsqldb.jar
ADD --checksum=sha256:b3aa7e7d26d726dff6266c1eb1d80c3e15349a4030cb0d8cf418d5c8caf0c9c5 $M/sqltool/2.7.4/sqltool-2.7.4.jar /opt/hsqldb/lib/sqltool.jar
RUN printf '%s  %s\n' \
      4aad3c109b5b04927d3bc663bf13535f830401ce /opt/hsqldb/lib/hsqldb.jar \
      86f901a053a21e78258ae61d9fbcaf3d51d4bb96 /opt/hsqldb/lib/sqltool.jar \
    | sha1sum -c -
COPY seed.sql start.sh /opt/hsqldb/
RUN chmod 755 /opt/hsqldb/start.sh
VOLUME /data
EXPOSE 9001 80
ENTRYPOINT ["/opt/hsqldb/start.sh"]
