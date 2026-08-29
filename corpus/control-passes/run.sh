#!/usr/bin/env bash
# Negative control: always passes. Keeps not_proven honest.
set -u

ERROR=99

if ! command -v python3 >/dev/null 2>&1; then
  echo "ERROR: python3 not found"
  exit "$ERROR"
fi

# Trivial, side-effect-free check — must not depend on locale, TZ, stack, or network.
out=$(python3 -c 'print(1 + 1)')
if [[ "$out" != "2" ]]; then
  echo "FAIL: expected 1+1==2, got ${out}"
  exit 1
fi

echo "PASS: control check 1+1==2"
exit 0
