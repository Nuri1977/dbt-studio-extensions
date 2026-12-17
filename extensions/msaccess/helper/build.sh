#!/bin/sh
# Rebuilds msaccess-helper.jar from src/ with a JDK 17 or later (javac and
# jar on PATH), against the bundled jars in ../vendor. The classes target
# Java 11, so the helper runs on Java 11+. --date makes the jar the same
# bytes on every build of the same source.
set -e
here=$(cd "$(dirname "$0")" && pwd)
vendor="$here/../vendor"
classpath="$vendor/ucanaccess-5.4.0.jar:$vendor/jackcess-5.2.0.jar:$vendor/jackcess-encrypt-5.2.0.jar"
out=$(mktemp -d)
javac --release 11 -encoding UTF-8 -cp "$classpath" -d "$out" \
  "$here/src/studio/msaccess/AccessHelper.java" "$here/src/studio/msaccess/ReadOnlyOpener.java"
jar --create --file "$here/msaccess-helper.jar" --date=2026-12-17T00:00:00Z -C "$out" .
rm -rf "$out"
echo "wrote $here/msaccess-helper.jar"
