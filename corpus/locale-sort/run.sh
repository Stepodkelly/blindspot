#!/usr/bin/env bash
# Asserts bytewise C collation order for [a, B, _].
# Passes under LC_ALL=C; fails under a working en_US.UTF-8 collation.
set -u

ERROR=99
FAIL=1

INPUT=$'a\nB\n_\n'
# Bytewise / C order: uppercase, then punctuation, then lowercase.
EXPECTED_C='B,_,a'

have_cmd() { command -v "$1" >/dev/null 2>&1; }

if ! have_cmd sort; then
  echo "ERROR: sort(1) not found"
  exit "$ERROR"
fi

# Effective locale the harness asked for (LC_ALL wins).
effective="${LC_ALL:-${LC_COLLATE:-${LANG:-}}}"

got=$(printf '%s' "$INPUT" | sort | paste -sd, -)
c_order=$(printf '%s' "$INPUT" | LC_ALL=C sort | paste -sd, -)

# If the harness requested en_US.UTF-8 but collation still matches C, the
# locale is missing or inert — that is an error, not a pass.
case "$effective" in
  en_US.UTF-8|en_US.utf8|en_US.UTF8|en_US*)
    if [[ "$got" == "$c_order" ]]; then
      echo "ERROR: LC_ALL=${effective} requested but collation matches C (locale unavailable?)"
      exit "$ERROR"
    fi
    ;;
esac

if [[ "$got" == "$EXPECTED_C" ]]; then
  echo "PASS: sort order is C-bytewise (${got})"
  exit 0
fi

echo "FAIL: expected C order ${EXPECTED_C}, got ${got} (LC_ALL=${effective:-unset})"
exit "$FAIL"
