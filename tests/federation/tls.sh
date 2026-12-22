#!/bin/bash
# A private CA for this process only. No system trust changes or public DNS.
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
certs=$(mktemp -d)
trap 'rm -rf -- "$certs"' EXIT
(
  cd "$certs"
  mkdir issued
  touch index.txt
  echo 1000 > serial
  cat > ca.cnf <<'CONFIG'
[ca]
default_ca = issuer
[issuer]
database = index.txt
new_certs_dir = issued
certificate = root.pem
private_key = root.key
serial = serial
default_md = sha256
default_days = 1
unique_subject = no
policy = names
x509_extensions = server
[names]
commonName = supplied
[server]
basicConstraints = critical,CA:false
extendedKeyUsage = serverAuth
subjectAltName = DNS:partner.example
CONFIG
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 \
    -subj '/CN=Trackarr disposable CA' -addext 'basicConstraints=critical,CA:true' \
    -addext 'keyUsage=critical,keyCertSign,cRLSign' -keyout root.key -out root.pem
  issue() {
    local name=$1
    shift
    openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
      -subj '/CN=partner.example' -keyout "$name.key" -out "$name.csr"
    openssl ca -batch -notext -config ca.cnf -in "$name.csr" -out "$name.pem" "$@"
  }
  issue original
  issue renewed
  issue expired -startdate 20200101000000Z -enddate 20210101000000Z
)
NODE_EXTRA_CA_CERTS="$certs/root.pem" ./node_modules/.bin/tsx tests/federation/tls.ts "$certs"
