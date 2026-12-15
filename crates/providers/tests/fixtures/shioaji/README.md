# Shioaji fixtures

- `snapshots.json`: recorded from a local Shioaji 1.8.1 server on 2026-12-15 (after market close).
- `stream.txt`: **synthetic**, built from the field names in the official HTTP streaming docs, because no
  tick arrives outside trading hours. Replace it with a recording made during a session (09:00–13:30
  Taipei) and keep the tests passing.
