# Start an isolated booking review

Run from the repository root with the approved, already installed Node 22 and project dependencies:

```sh
node scripts/start-booking-review.mjs
```

Keep the terminal open and wait for `READY`.
Open the printed URLs; read synthetic credentials from the private manifest at the printed path.
Give that manifest to the [review coordinator](../../docs/booking-review-agents.md).

## Select a fresh scenario

```sh
node scripts/start-booking-review.mjs --phase assignment
node scripts/start-booking-review.mjs --phase closed
```

Default: `booking` with booking/editing open.
Use `assignment` after the booking cutoff, or `closed` after both cutoffs.
Stop and restart for a fresh scenario.

## Use distinct ports and explicit browser access

Defaults bind only `127.0.0.1`:

```sh
node scripts/start-booking-review.mjs \
  --frontend-port 4310 --backend-port 4311 --mailbox-port 4312
```

Choose unused ports for concurrent reviews; occupied ports cause failure.

Only when an approved browser container needs access, explicitly select both the bind address and a browser-reachable hostname or IPv4 address:

```sh
node scripts/start-booking-review.mjs \
  --host 0.0.0.0 --browser-host YOUR_REACHABLE_HOST
```

**Warning: this exposes dummy accounts and personal booking links over HTTP beyond loopback.**
Use only a trusted isolated network, with all three ports reachable from the approved browser.

## Stop only your run

Press Ctrl+C in the launcher's terminal, or send SIGTERM to that launcher.
Artifacts remain under its printed `.reviews/booking-runs/run-<unique-id>/` directory.
After shutdown, delete only that exact run directory if no longer needed.
Never remove `.reviews` wholesale or touch `.data`.
Keep manifests, credentials and captured mail private.

## Inspect failures before retrying

Follow the printed log path and recovery instructions.
Resolve the reported blocker, then start a fresh run.
