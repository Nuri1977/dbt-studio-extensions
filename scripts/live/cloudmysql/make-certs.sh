#!/bin/sh
# Makes a test CA and a server certificate for the name `localhost` (and not
# for 127.0.0.1, so that VERIFY_IDENTITY can be seen refusing an address the
# certificate does not name). Writes ca.crt, ca.key, server.crt, server.key
# into the folder given (default: ./certs next to this script). Test only:
# never use these files for a real server.
set -e
out=${1:-"$(dirname "$0")/certs"}
mkdir -p "$out" && cd "$out"
openssl ecparam -name prime256v1 -genkey -noout -out ca.key
openssl req -x509 -new -key ca.key -sha256 -days 3650 -subj "/CN=Studio Live Test CA (MySQL)" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" -out ca.crt
openssl ecparam -name prime256v1 -genkey -noout -out server.key
openssl req -new -key server.key -subj "/CN=localhost" -out server.csr
printf "subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n" > ext.cnf
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 3650 -sha256 -extfile ext.cnf -out server.crt
rm -f server.csr ext.cnf ca.srl
# The server runs as uid 1001 (mysql) in the Percona image and must read its key.
chmod 644 server.key server.crt ca.crt
echo "Made $out/ca.crt, server.crt and server.key"
