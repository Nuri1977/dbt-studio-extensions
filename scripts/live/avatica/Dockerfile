# Apache Calcite Avatica 1.30.0 standalone server in front of HSQLDB 2.7.4,
# for the live tests of the Apache Calcite Avatica extension. Four Avatica
# servers share one HSQLDB database `demo` (SCOTT / TIGER, with the SCOTT
# demo tables and a DEMO schema, from demo.script):
#   8765  JSON, no HTTP sign-in
#   8766  Protobuf, no HTTP sign-in
#   8767  JSON, HTTP Basic sign-in   (AVATICA_HTTP_USER / AVATICA_HTTP_PASSWORD)
#   8768  Protobuf, HTTP Digest sign-in
# The standalone server has no sign-in option, so 8767 and 8768 run
# AuthServer.java, a few lines on Avatica's own HttpServer.Builder.
# The jars come from Maven Central; their SHA-1 there are checked below,
# and ADD pins the SHA-256 of the same files.
ARG M=https://repo1.maven.org/maven2

FROM mirror.gcr.io/eclipse-temurin:21-jdk AS build
ARG M
ADD --checksum=sha256:613b6592fd08dd822cbfabbfb58069430c2f6dfe87f6f2fe39406178409451e1 $M/org/apache/calcite/avatica/avatica-standalone-server/1.30.0/avatica-standalone-server-1.30.0-shadow.jar /opt/avatica/lib/avatica-server.jar
ADD --checksum=sha256:5fab2bb4384ac06b762638c8fa2740c944b8d080e4796c0c6c2af8b90dd4e5ad $M/org/hsqldb/hsqldb/2.7.4/hsqldb-2.7.4.jar /opt/avatica/lib/hsqldb.jar
RUN printf '%s  %s\n' \
      e85cce321b88602554652f2465a26f08bf5dfb41 /opt/avatica/lib/avatica-server.jar \
      4aad3c109b5b04927d3bc663bf13535f830401ce /opt/avatica/lib/hsqldb.jar \
    | sha1sum -c -
COPY AuthServer.java /src/
RUN mkdir -p /opt/avatica/classes \
 && javac --release 21 -cp /opt/avatica/lib/avatica-server.jar -d /opt/avatica/classes /src/AuthServer.java

FROM mirror.gcr.io/eclipse-temurin:21-jre
COPY --from=build /opt/avatica /opt/avatica
COPY demo.script start.sh /opt/avatica/
RUN chmod 755 /opt/avatica/start.sh
VOLUME /data
EXPOSE 8765 8766 8767 8768
ENTRYPOINT ["/opt/avatica/start.sh"]
