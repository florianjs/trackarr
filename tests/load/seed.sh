#!/bin/bash
# seed.sh <lo> <hi> : add members lo..hi and their data (on the test server)
D=$(cd "$(dirname "$0")" && pwd)
[ -f "$D/creds.json" ] || python3 "$D/creds.py" >/dev/null
export SALT=$(python3 -c "import json;print(json.load(open('$D/creds.json'))['salt'])")
export STORED=$(python3 -c "import json;print(json.load(open('$D/creds.json'))['stored'])")
docker exec -i -e SALT -e STORED -e LO="$1" -e HI="$2" trackarr-db sh -c 'PGPASSWORD=$POSTGRES_PASSWORD psql -q -U $POSTGRES_USER -d $POSTGRES_DB -v lo="$LO" -v hi="$HI" -v salt="$SALT" -v stored="$STORED"' < "$D/seed.sql" 2>&1 | grep -vE "^Time: [0-9.]+ ms$|^$" | tail -14
