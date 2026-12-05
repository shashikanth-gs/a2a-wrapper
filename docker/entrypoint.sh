#!/bin/sh
# Shared by all wrapper images.
set -e

# Corporate proxy (TLS inspection): mount the CA certificate at this path.
CA=/etc/ssl/certs/corporate-ca.crt
if [ -f "$CA" ]; then
  cat /etc/ssl/certs/ca-certificates.crt "$CA" > /tmp/combined-ca-bundle.crt
  export SSL_CERT_FILE=/tmp/combined-ca-bundle.crt
  export NODE_EXTRA_CA_CERTS="$CA"
fi

exec node /app/dist/cli.js "$@"
