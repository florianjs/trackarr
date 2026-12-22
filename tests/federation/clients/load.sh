#!/usr/bin/env bash
# Run independently of the Docker scenarios to reduce measurement noise.
set -euo pipefail
cd "$(dirname "$0")/../../.."
out=e2e-results/federation/v2/load
case "${1:-}" in
  --paired) out=e2e-results/federation/v2/paired/local ;;
  '') ;;
  *) echo "usage: $0 [--paired]" >&2; exit 2 ;;
esac
mkdir -p "$out"
echo 'Benchmark incomplete. Inspect the build and process logs.' > "$out/report.md"
cargo test --manifest-path tracker/Cargo.toml --release --locked --offline --features peer-lab --no-run \
  --message-format=json > "$out/build.jsonl"
exe=$(node -e 'for(const line of require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n")){
  const x=JSON.parse(line)
  if(x.executable && x.profile.test && x.target.name==="trackarr-tracker")console.log(x.executable)
}' "$out/build.jsonl")
test -x "$exe"
if [[ ${1:-} == --paired ]]; then
  sh tests/federation/clients/matrix.sh "$exe" > "$out/matrix.log"
  exec node tests/federation/clients/report.mjs "$out" --paired
fi
export LC_ALL=C
export DATABASE_URL=postgres://unused:unused@127.0.0.1:1/unused REDIS_URL=redis://127.0.0.1:1
if [[ $(uname) == Darwin ]]; then
  timer=(-l)
else
  timer=(-v)
fi
export LAB_SHAPE LAB_PEERS LAB_MODE
for profile in spread-300000 spread-60000 spread-120000 hot-300000; do
  LAB_SHAPE=${profile%-*}
  LAB_PEERS=${profile#*-}
  for LAB_MODE in off on; do
    file="$out/$profile-$LAB_MODE.log"
    /usr/bin/time "${timer[@]}" "$exe" --ignored --exact tracker::tests::load::population --nocapture > "$file" 2>&1 || { cat "$file"; exit 1; }
    echo "$profile $LAB_MODE"
    grep 'RESULT ' "$file"
  done
done
node tests/federation/clients/report.mjs "$out"
