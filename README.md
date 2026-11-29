# Ledger branch (append-only)

Machine-written research results and live alert records for PT Terminal's Strategies section.

* `strat/<strategy>/latest/` – most recent research output (summary, trades, registry)
* `strat/<strategy>/history/<UTC timestamp>/` – every research run, never overwritten
* `alerts/` – live signals as first observed, plus later state changes (never edited in place)

Commits are made by GitHub Actions. Git history is the audit trail: a recommendation can always be traced to the
run, configuration hash and code commit that produced it.
