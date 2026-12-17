#!/bin/sh
# Builds ipv4shim.so next to this script with the host's gcc (only needed on
# a Docker host whose kernel has IPv6 switched off; see ipv4shim.c).
set -e
here=$(cd "$(dirname "$0")" && pwd)
gcc -shared -fPIC -O2 -o "$here/ipv4shim.so" "$here/ipv4shim.c" -ldl
echo "wrote $here/ipv4shim.so"
