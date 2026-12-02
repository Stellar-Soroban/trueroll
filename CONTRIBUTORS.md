# Contributors

trueroll is a small game with a lot of people behind it. This file credits everyone whose work has
landed on `main`.

| Contributor | Contribution |
| --- | --- |
| [@Ayinkx](https://github.com/Ayinkx) | Maintainer — commit-reveal contract, Express API, React front end, house bot and deployment. |
| [@md1qamar](https://github.com/md1qamar) | [Troubleshooting section](https://github.com/Stellar-Soroban/trueroll/pull/49) for the README, and [cross-tab syncing of saved games](https://github.com/Stellar-Soroban/trueroll/pull/50) so two tabs cannot show different state. |
| [@Beehtrix](https://github.com/Beehtrix) | [Header and footer layout pass](https://github.com/Stellar-Soroban/trueroll/pull/51) that keeps the page readable at 375px. |
| [@olatechy0](https://github.com/olatechy0) | [Loading state while the house commitment is read](https://github.com/Stellar-Soroban/trueroll/pull/52), so the play button no longer looks ready before it is. |
| [@Hey-Yetunde](https://github.com/Hey-Yetunde) | [Dice picker as a real radiogroup](https://github.com/Stellar-Soroban/trueroll/pull/53) — arrow keys, Home/End, and screen-reader announcements. |
| [@olaams-tech](https://github.com/olaams-tech) | [Refund button only after the 24-hour window](https://github.com/Stellar-Soroban/trueroll/pull/54), with a countdown in the meantime. |
| [@jiggy-techy](https://github.com/jiggy-techy) | [Wallet network check before connecting](https://github.com/Stellar-Soroban/trueroll/pull/55), refusing mainnet wallets. |
| [@arike-tech](https://github.com/arike-tech) | [API rate limiting and request logging](https://github.com/Stellar-Soroban/trueroll/pull/56), with request ids on every response. |
| [@victoranthony914-del](https://github.com/victoranthony914-del) | [CI: wasm size budget, `cargo audit` and a testnet smoke game](https://github.com/Stellar-Soroban/trueroll/pull/57). |
| [@Ayinkx01](https://github.com/Ayinkx01) | [Idempotent testnet deploy](https://github.com/Stellar-Soroban/trueroll/pull/58) — dry run, bankroll funding, and a contract id derived from the salt. |
| [@Savvy-B19](https://github.com/Savvy-B19) | [House bot failure alerts](https://github.com/Stellar-Soroban/trueroll/pull/59) and a staleness check before rotating the commitment. |

## Adding yourself

Land a pull request and you get a row here. Open an issue first if you want to agree on the approach,
and [CONTRIBUTING.md](CONTRIBUTING.md) has the commands CI runs.
