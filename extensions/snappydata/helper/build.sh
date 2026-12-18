#!/bin/sh
# Rebuilds snappydata-helper.jar from src/ with a JDK 17 or later (javac and
# jar on PATH). The classes target Java 11, so the helper runs on Java 11+.
# The helper uses only java.sql, so it builds without the SnappyData jars.
# src/resources/log4j2.properties goes in at the jar's root, where log4j
# finds it (see that file). --date makes the jar the same bytes on every
# build of the same source.
set -e
here=$(cd "$(dirname "$0")" && pwd)
out=$(mktemp -d)
javac --release 11 -encoding UTF-8 -d "$out" "$here/src/studio/snappydata/SnappyDataHelper.java"
cp "$here/src/resources/log4j2.properties" "$out/log4j2.properties"
jar --create --file "$here/snappydata-helper.jar" --date=2026-12-18T00:00:00Z -C "$out" .
rm -rf "$out"
echo "wrote $here/snappydata-helper.jar"
