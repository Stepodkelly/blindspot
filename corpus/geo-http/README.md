# geo-http

**Bug class:** Geo-gated or geo-assumed HTTP behavior. The program assumes
egress is in the United States (compliance, CDN variant, feature flag) and
breaks when a residential proxy exits from another country.

**Blame axis:** `network` (Bright Data residential geo)

**Why it's realistic:** Bot scores, paywalls, and "available in your region"
APIs change by egress IP. Teams reproduce from a US office VPN and never see
the DE/BR failure mode until production traffic shifts.

**Expectation:** Pass on direct US egress (and US proxy). Fail when egress
country ≠ `US` (e.g. `proxy-de`). No network at all → exit `99` (error),
never a silent pass.
