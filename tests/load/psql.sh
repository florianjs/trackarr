#!/bin/bash
# psql.sh "<sql>" : run SQL as superuser in the VM database
docker exec -i trackarr-db sh -c 'PGPASSWORD=$POSTGRES_PASSWORD psql -q -U $POSTGRES_USER -d $POSTGRES_DB -At -F " | " -c "$0"' "$1"
