#!/usr/bin/env bash
# Only the disposable cluster in this container. There is no Docker socket.
set -euo pipefail
[[ -f /.dockerenv && ${FULL_RESTORE:-} == 1 ]]
[[ "$1 $2 $3" == "compose -f docker-compose.prod.yml" ]]
shift 3
case "$1" in
  ps) echo postgres ;;
  stop) [[ "$*" == "stop app tracker" && ! -e /runtime/live ]] ;;
  exec)
    [[ $2 == -T ]]
    shift 2
    case "$1 $2" in
      'postgres pg_dump') pg_dump --version ;;
      'postgres sh')
        if [[ $4 == *'POSTGRES_DB'* && $4 == printf* ]]; then echo rehearsal
        elif [[ $4 == printf* ]]; then echo postgres
        elif [[ $4 == *'exec psql'* ]]; then runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -At -d rehearsal
        else runuser -u postgres -- pg_dump --no-owner --no-privileges rehearsal
        fi ;;
      '-e TARGET_DB='*)
        database=${2#TARGET_DB=}
        [[ $database =~ ^(postgres|rehearsal|trackarr_restore_[0-9]+_[0-9]+_[0-9]+)$ ]]
        shift 7
        runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d "$database" "$@" ;;
      'app tar') [[ -e /runtime/live ]] && tar -cf - uploads ;;
      *) exit 1 ;;
    esac ;;
  *) exit 1 ;;
esac
