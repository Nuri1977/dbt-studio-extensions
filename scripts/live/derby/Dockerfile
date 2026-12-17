# Apache Derby 10.16.1.1 network server for the live tests of the Derby
# extension, on 0.0.0.0:1527 with built-in users (app / DERBY_PASSWORD).
# start.sh seeds the database `demo` once (APP.FLIGHTS and the view
# APP.DELAYED_FLIGHTS from seed.sql).
# 10.16.1.1 is the newest Derby that runs on Java 17: the 10.17 jars are
# compiled for Java 19 and later. The jars come from Maven Central; their
# SHA-1 there are checked below, and ADD pins the SHA-256 of the same files.
FROM mirror.gcr.io/eclipse-temurin:17-jre
ARG M=https://repo1.maven.org/maven2/org/apache/derby
ADD --checksum=sha256:ede804cb04e871d7c52d2414e952ab939f9ef243abb7bd0ce7dbeb6e1e28bd0b $M/derby/10.16.1.1/derby-10.16.1.1.jar /opt/derby/lib/derby.jar
ADD --checksum=sha256:e86abd0ea3fadfe8e0f7565049c59b035b4cf7234c056bfe678d5fdfed894382 $M/derbynet/10.16.1.1/derbynet-10.16.1.1.jar /opt/derby/lib/derbynet.jar
ADD --checksum=sha256:db052f92508e966ee8b0c5c9eca84cb11cbf0b0d78e608dc89340d4bb6c07314 $M/derbytools/10.16.1.1/derbytools-10.16.1.1.jar /opt/derby/lib/derbytools.jar
ADD --checksum=sha256:27d4be683a45f6c15940167277ce39bb7e26b9f6dc0bc05efbcf813cac5d2b8f $M/derbyshared/10.16.1.1/derbyshared-10.16.1.1.jar /opt/derby/lib/derbyshared.jar
RUN printf '%s  %s\n' \
      f9ca2054b3e33ec3f3f19df4a7490352d82de54a /opt/derby/lib/derby.jar \
      7ebe74967de9f325ac382887e9cdbfdbe639a84c /opt/derby/lib/derbynet.jar \
      32a5335f9087022cd8ca5c85f35f8c844b1360a9 /opt/derby/lib/derbytools.jar \
      77a3ec6b9791c7c29c76148c5d56fc1f3f12d638 /opt/derby/lib/derbyshared.jar \
    | sha1sum -c -
COPY seed.sql start.sh derby.properties /opt/derby/
RUN chmod 755 /opt/derby/start.sh
VOLUME /data
EXPOSE 1527
ENTRYPOINT ["/opt/derby/start.sh"]
