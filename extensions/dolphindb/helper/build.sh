#!/bin/sh
# Rebuilds dolphindb-helper.jar from src/ with a JDK 17 or later (javac and
# jar on PATH), against the bundled DolphinDB Java API in ../vendor. The
# classes target Java 11, so the helper runs on Java 11+. --date makes the
# jar the same bytes on every build of the same source.
set -e
here=$(cd "$(dirname "$0")" && pwd)
out=$(mktemp -d)
javac --release 11 -encoding UTF-8 -cp "$here/../vendor/dolphindb-javaapi-3.00.6.1.jar" -d "$out" \
  "$here/src/studio/dolphindb/DolphinDBHelper.java"
jar --create --file "$here/dolphindb-helper.jar" --date=2026-12-17T00:00:00Z -C "$out" .
rm -rf "$out"
echo "wrote $here/dolphindb-helper.jar"
