# Backend

Express API for TrueRoll plus the house bot that settles games.

## House bot

The bot runs from `.github/workflows/house.yml` every five minutes and can be started by hand with
`workflow_dispatch`. It needs these repository values:

| Name | Kind | Purpose |
| --- | --- | --- |
| `HOUSE_SECRET` | secret | Seed that derives the house commitments and reveals |
| `CONTRACT_ID` | variable | Deployed contract to settle |
| `STELLAR_RPC_URL` | variable | Soroban RPC endpoint (defaults to testnet) |
| `HOUSE_COMMIT_MAX_AGE_SECS` | variable | Maximum age of the latest `HouseCommitted` event before the run fails (default `3600`) |
| `HOUSE_ALERT_WEBHOOK` | secret | Incoming webhook URL (Slack or Discord) that receives failed-run alerts |

Local run:

```bash
HOUSE_SECRET=S... CONTRACT_ID=C... node scripts/house.mjs
```

The bot checks how old the latest `HouseCommitted` event is, reveals games that are waiting on the
house, rotates the commitment, and then fails if that check found the commitment older than
`HOUSE_COMMIT_MAX_AGE_SECS`. It reveals and rotates first so the next run is healthy; the check runs
before rotation because rotation always makes the commitment fresh.

## Failure alerts

The workflow's last step runs only when an earlier step failed. It writes the run URL and the last 20
lines of bot output to the Actions run summary, then posts the same text to `HOUSE_ALERT_WEBHOOK` with
`curl`. No other notification service is used. If the secret is not configured, the step still writes
the summary and fails with an explicit error, so a missing webhook is visible instead of silent.

## API

See the root [README](../README.md) for endpoints, the contract interface and local setup.
