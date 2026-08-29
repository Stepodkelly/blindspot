# locale-sort

**Bug class:** Unspecified sort / collation order. Code assumes bytewise `C`
ordering (`A` < `_` < `a`) but production runs under a UTF-8 locale where
collation is case-insensitive-ish and punctuation is weighted differently.

**Blame axis:** `locale`

**Why it's realistic:** Build scripts, report generators, and "deterministic"
test golden files often call `sort` or `sorted()` without setting `LC_ALL=C`.
CI on a minimal image (C locale) passes; a developer's laptop or a
`en_US.UTF-8` container reorders rows and breaks diffs or binary search
invariants.

**Expectation:** Pass under `LC_ALL=C`. Fail under `LC_ALL=en_US.UTF-8`.
If the requested UTF-8 locale is missing, exit `99` (error), never a false pass.
