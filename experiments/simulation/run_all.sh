#!/bin/sh
# All runs: 3 habit patterns x 5 seeds x 3 versions, four at a time. The unchanging static baseline is run too.
cd "$(dirname "$0")" && mkdir -p out/runs && rm -f out/runs/*.csv out/run_log*.txt
lane() { w=$1; shift; for j in "$@"; do set -- $(echo "$j" | tr ':' ' '); node simulate.js --pattern "$1" --profile "$2" --seed "$3" --worker "$w" >> "out/run_log_$w.txt" 2>&1 || echo "FAILED $j" >> "out/run_log_$w.txt"; done; }
jobs_for() { i=0; for s in 1 2 3 4 5; do for p in steady typical mobile; do for v in carma v3 static; do [ $((i % 4)) -eq "$1" ] && echo "$p:$v:$s"; i=$((i + 1)); done; done; done; }
for w in 0 1 2 3; do lane $w $(jobs_for $w) & done
wait
echo "finished: $(ls out/runs/*.csv | wc -l) of 45 runs, $(cat out/run_log_*.txt | grep -c FAILED) failed"
