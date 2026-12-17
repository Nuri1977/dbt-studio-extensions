#!/bin/sh
# Rebuilds informix-helper.jar from src/ with a JDK 17 or later (javac and
# jar on PATH). The classes target Java 11, so the helper runs on Java 11+.
# It needs no driver to build: the Informix JDBC driver is loaded by name
# when it runs. --date makes the jar the same bytes on every build.
set -e
here=$(cd "$(dirname "$0")" && pwd)
out=$(mktemp -d)
javac --release 11 -encoding UTF-8 -d "$out" "$here/src/studio/informix/InformixHelper.java"
jar --create --file "$here/informix-helper.jar" --date=2026-12-17T00:00:00Z -C "$out" .
rm -rf "$out"
echo "wrote $here/informix-helper.jar"
