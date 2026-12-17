# H2 Database 2.3.232 in server mode for the live tests of the H2 extension:
# the TCP server on 9092 and the PostgreSQL-compatible server on 5435, both
# open to other hosts, with -ifNotExists (test servers only) and the base
# folder /data. start.sh seeds the database `demo` once (table flights and
# view delayed_flights from seed.sql) with the settings the PostgreSQL
# server opens databases with.
# The jar comes from Maven Central; its SHA-1 there is
# 4fcc05d966ccdb2812ae8b9a718f69226c0cf4e2, and the SHA-256 below is of the
# same file.
FROM mirror.gcr.io/eclipse-temurin:17-jre
ADD --checksum=sha256:8dae62d22db8982c3dcb3826edb9c727c5d302063a67eef7d63d82de401f07d3 \
    https://repo1.maven.org/maven2/com/h2database/h2/2.3.232/h2-2.3.232.jar /opt/h2/h2.jar
RUN echo "4fcc05d966ccdb2812ae8b9a718f69226c0cf4e2  /opt/h2/h2.jar" | sha1sum -c - && mkdir -p /data
COPY seed.sql start.sh /opt/h2/
RUN chmod 755 /opt/h2/start.sh
VOLUME /data
EXPOSE 5435 9092
ENTRYPOINT ["/opt/h2/start.sh"]
