#!/usr/bin/env bash
# Asserts local calendar day of a fixed UTC instant equals the UTC date.
# Passes under TZ=UTC; fails under TZ=Pacific/Auckland (dateline / +13).
set -u

ERROR=99
FAIL=1

# 2024-01-01 11:00:00 UTC → Auckland NZDT (UTC+13) is 2024-01-02 00:00.
UTC_EPOCH=1704106800
EXPECTED_UTC_DATE='2024-01-01'

if ! command -v python3 >/dev/null 2>&1; then
  echo "ERROR: python3 not found"
  exit "$ERROR"
fi

# Apply TZ from the environment (harness sets it). time.tzset() required on macOS.
result=$(python3 - "$UTC_EPOCH" "$EXPECTED_UTC_DATE" <<'PY'
import os, sys, time

epoch = int(sys.argv[1])
expected = sys.argv[2]

# Ensure libc sees TZ; empty/missing → system default (still OK for most hosts).
if "TZ" in os.environ:
    time.tzset()

local_date = time.strftime("%Y-%m-%d", time.localtime(epoch))
utc_date = time.strftime("%Y-%m-%d", time.gmtime(epoch))
tz = os.environ.get("TZ", "(system default)")

if utc_date != expected:
    print(f"ERROR: fixture broken: gmtime of {epoch} is {utc_date}, expected {expected}")
    sys.exit(99)

if local_date == expected:
    print(f"PASS: local date for {expected} 11:00 UTC is {local_date} (TZ={tz})")
    sys.exit(0)

print(
    f"FAIL: expected local calendar day {expected}, got {local_date} "
    f"for {expected} 11:00 UTC (TZ={tz})"
)
sys.exit(1)
PY
)
rc=$?
printf '%s\n' "$result"
exit "$rc"
