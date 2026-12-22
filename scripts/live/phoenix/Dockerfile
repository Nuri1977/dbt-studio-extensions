# Apache HBase 2.5.10 standalone + Apache Phoenix 5.2.1 + Phoenix Query
# Server 6.0.0, for the Rosetta Studio Phoenix extension's tests.
#
# The release files come from archive.apache.org/dist and were checked
# against their published SHA-512 before they were unpacked here (see
# fetch.sh): hbase/2.5.10/hbase-2.5.10-hadoop3-bin.tar.gz,
# phoenix/phoenix-5.2.1/phoenix-hbase-2.5-5.2.1-bin.tar.gz and
# phoenix/phoenix-queryserver-6.0.0/phoenix-queryserver-6.0.0-bin.tar.gz.
# HBase's docs, shaded client jars and JRuby shell were left out.
FROM mirror.gcr.io/eclipse-temurin:17-jre
COPY hbase /opt/hbase
COPY pqs /opt/pqs
COPY start.sh /opt/start.sh
ENV HBASE_HOME=/opt/hbase JAVA_HOME=/opt/java/openjdk
EXPOSE 8765 16010
CMD ["/opt/start.sh"]
