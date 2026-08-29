# timezone-boundary

**Bug class:** Off-by-one calendar day. A UTC instant is formatted with
`localtime` and compared to the UTC date string, which breaks across the
dateline when local offset pushes past midnight.

**Blame axis:** `timezone`

**Why it's realistic:** Billing cutoffs, "expires on", and cron "daily" jobs
often mix UTC storage with local display. `2024-01-01 11:00 UTC` is still
1 January in UTC (and in US/EU), but is already 2 January 00:00 under
`Pacific/Auckland` (NZDT, UTC+13).

**Expectation:** Pass under `TZ=UTC`. Fail under `TZ=Pacific/Auckland`.
