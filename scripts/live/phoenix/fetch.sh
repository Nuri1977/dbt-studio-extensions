#!/bin/sh
# Downloads the three release files, checks each against its published
# SHA-512 and unpacks what the image needs into hbase/ and pqs/.
set -eu
A=https://archive.apache.org/dist
mkdir -p dl && cd dl
for f in hbase/2.5.10/hbase-2.5.10-hadoop3-bin.tar.gz \
         phoenix/phoenix-5.2.1/phoenix-hbase-2.5-5.2.1-bin.tar.gz \
         phoenix/phoenix-queryserver-6.0.0/phoenix-queryserver-6.0.0-bin.tar.gz; do
  n=$(basename "$f")
  curl -sSfLO "$A/$f.sha512"; curl -sSfLO "$A/$f"
  want=$(sed -e 's/^[^:]*://' "$n.sha512" | tr -d ' \n' | tr 'A-F' 'a-f')
  have=$(sha512sum "$n" | cut -d' ' -f1)
  [ "$want" = "$have" ] || { echo "SHA-512 mismatch for $n"; exit 1; }
done
cd ..
tar -xzf dl/hbase-2.5.10-hadoop3-bin.tar.gz && mv hbase-2.5.10-hadoop3 hbase
rm -rf hbase/docs hbase/lib/shaded-clients hbase/lib/ruby
mkdir -p pqs
tar -xzf dl/phoenix-hbase-2.5-5.2.1-bin.tar.gz phoenix-hbase-2.5-5.2.1-bin/phoenix-server-hbase-2.5-5.2.1.jar phoenix-hbase-2.5-5.2.1-bin/phoenix-client-embedded-hbase-2.5-5.2.1.jar
mv phoenix-hbase-2.5-5.2.1-bin/phoenix-server-hbase-2.5-5.2.1.jar hbase/lib/
mv phoenix-hbase-2.5-5.2.1-bin/phoenix-client-embedded-hbase-2.5-5.2.1.jar pqs/
# Phoenix's LICENSE and NOTICE go with its jars.
tar -xzf dl/phoenix-hbase-2.5-5.2.1-bin.tar.gz phoenix-hbase-2.5-5.2.1-bin/LICENSE phoenix-hbase-2.5-5.2.1-bin/NOTICE \
  && mv phoenix-hbase-2.5-5.2.1-bin/LICENSE pqs/PHOENIX-LICENSE && mv phoenix-hbase-2.5-5.2.1-bin/NOTICE pqs/PHOENIX-NOTICE || true
tar -xzf dl/phoenix-queryserver-6.0.0-bin.tar.gz
mv phoenix-queryserver-6.0.0/phoenix-queryserver-6.0.0.jar phoenix-queryserver-6.0.0/lib/slf4j-simple-1.7.30.jar pqs/
rm -rf phoenix-hbase-2.5-5.2.1-bin phoenix-queryserver-6.0.0
cp hbase-site.xml hbase/conf/hbase-site.xml
rm -rf dl
# then: docker compose --profile phoenix up -d --build (or docker build .)
