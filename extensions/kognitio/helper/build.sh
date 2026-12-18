#!/bin/sh
# Rebuilds kognitio-helper.jar from src/ with a JDK 17 or later (javac and jar
# on PATH). The classes target Java 11, so the helper runs on Java 11+. The
# helper uses only the JDK: the Kognitio JDBC driver is found at run time.
# --date makes the jar the same bytes on every build of the same source.
set -e
here=$(cd "$(dirname "$0")" && pwd)
out=$(mktemp -d)
javac --release 11 -encoding UTF-8 -d "$out" "$here/src/studio/kognitio/KognitioHelper.java"
jar --create --file "$here/kognitio-helper.jar" --date=2026-12-18T00:00:00Z -C "$out" .
rm -rf "$out"
echo "wrote $here/kognitio-helper.jar"
