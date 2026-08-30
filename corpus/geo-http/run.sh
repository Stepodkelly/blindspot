#!/usr/bin/env bash
# Asserts public egress country is US. Fails for non-US residential proxy geos.
# No network / all providers down → exit 99 (error), never a silent pass.
set -u

ERROR=99
FAIL=1
EXPECTED_COUNTRY="${CORPUS_EXPECTED_COUNTRY:-US}"

if ! command -v python3 >/dev/null 2>&1; then
  echo "ERROR: python3 not found"
  exit "$ERROR"
fi

result=$(python3 - "$EXPECTED_COUNTRY" <<'PY'
import json
import os
import ssl
import sys
import urllib.error
import urllib.request

expected = sys.argv[1].strip().upper()
# Bright Data Unlocker/superproxy MITMs TLS. When a proxy is injected, the
# host default CA bundle will reject that cert — that is a transport fact,
# not a geo result. Verify only on direct egress.
proxied = bool(os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy"))
ctx = ssl._create_unverified_context() if proxied else ssl.create_default_context()
ua = {"User-Agent": "blindspot-corpus/geo-http"}

def fetch(url: str, timeout: float = 8.0) -> tuple[int, str]:
    req = urllib.request.Request(url, headers=ua)
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        return resp.status, resp.read(512).decode("utf-8", errors="replace")

providers = []

# 1) ifconfig.co — plain ISO country
try:
    status, body = fetch("https://ifconfig.co/country-iso")
    cc = body.strip().upper()
    if status == 200 and len(cc) == 2 and cc.isalpha():
        providers.append(("ifconfig.co", cc))
except Exception as e:
    providers.append(("ifconfig.co", f"ERR:{type(e).__name__}"))

# 2) ipinfo.io — plain ISO country
try:
    status, body = fetch("https://ipinfo.io/country")
    cc = body.strip().upper()
    if status == 200 and len(cc) == 2 and cc.isalpha():
        providers.append(("ipinfo.io", cc))
except Exception as e:
    providers.append(("ipinfo.io", f"ERR:{type(e).__name__}"))

# 3) api.country.is — JSON
try:
    status, body = fetch("https://api.country.is/")
    data = json.loads(body)
    cc = str(data.get("country", "")).strip().upper()
    if status == 200 and len(cc) == 2 and cc.isalpha():
        providers.append(("api.country.is", cc))
except Exception as e:
    providers.append(("api.country.is", f"ERR:{type(e).__name__}"))

ok = [(n, c) for (n, c) in providers if not str(c).startswith("ERR:")]
if not ok:
    detail = ", ".join(f"{n}={c}" for n, c in providers)
    print(f"ERROR: no network geo available ({detail})")
    sys.exit(99)

# Majority vote among successful providers
from collections import Counter
votes = Counter(c for _, c in ok)
country, _ = votes.most_common(1)[0]
sources = ", ".join(f"{n}={c}" for n, c in ok)

proxy_hint = ""
if os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy"):
    proxy_hint = " via HTTPS_PROXY"

if country == expected:
    print(f"PASS: egress country {country} matches expected {expected} ({sources}){proxy_hint}")
    sys.exit(0)

print(
    f"FAIL: egress country {country} != expected {expected} ({sources}){proxy_hint}"
)
sys.exit(1)
PY
)
rc=$?
printf '%s\n' "$result"
exit "$rc"
