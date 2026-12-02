# Contributing

Thanks for helping. The issue tracker holds the work: every issue states the file, the problem and the
acceptance criteria, so you do not need to guess the scope.

## Setup

```bash
git clone https://github.com/Stellar-Soroban/trueroll.git
cd trueroll
```

You need Node.js 20+, npm and Rust with the `wasm32v1-none` target (Rust 1.84+).

## Running the checks

Run the checks for the part you touched; CI runs all of them.

```bash
# contract
cd contract
cargo fmt --all -- --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test
cargo build --target wasm32v1-none --release

# backend
cd backend
npm install
npm test

# frontend
cd frontend
npm ci
npm run lint
npm run format:check
npm test
npm run build
```

### CI-only checks

The contract job also fails when the release wasm is larger than `WASM_SIZE_LIMIT_BYTES` (262144,
the Soroban limit), printing the actual and allowed sizes. It runs `cargo audit` against a generated
`Cargo.lock`; to ignore a reviewed advisory, add `--ignore RUSTSEC-0000-0000` to the audit step and
link the review in the commit message.

A testnet smoke job runs on `main` and on manual dispatches (`workflow_dispatch`). It deploys a
throwaway contract with friendbot keys, initializes it, places and reveals one bet, settles it, and
checks that the 24h refund is still refused early. No repository secrets are needed; a real refund
cannot complete in a fresh run.

## Workflow

1. Pick an issue, or open one describing what you want to change.
2. Branch from `main`: `git switch -c fix/short-description`.
3. Keep the change small and focused. One issue per pull request.
4. Add a test or extend an existing one when the change touches behaviour.
5. Make sure the checks above pass.
6. Open a pull request and link the issue with `Closes #123`.

## Code style

- Rust: `cargo fmt`, and no new `clippy` warnings; the contract is `no_std`.
- JavaScript: `npm run format` (Prettier) and `npm run lint` in `frontend/`.
- Commit messages: `type: summary` (`fix:`, `feat:`, `docs:`, `test:`, `chore:`).

## Claiming an issue

You do not need permission to start. Comment on the issue saying you are taking it, and open the pull
request when it is ready. If you stop working on it, say so in the same issue so someone else can pick
it up. Issues labelled `good first issue` are sized for a first contribution.

Complexity labels map to the points this repo uses for contributor rewards: `complexity: trivial`
(100), `complexity: medium` (150), `complexity: high` (200).

## Review and credit

Pull requests are squash-merged into `main`, so the squashed commit keeps you as its author and the
contribution is counted on your GitHub profile. Expect a review within a few days; a CI failure needs
fixing before merge. If your first pull request sits at "action required", that is GitHub holding a
workflow run for maintainer approval — it will be approved, not ignored.

## Labels

| Label | Meaning |
| --- | --- |
| `area: contracts` | Soroban contract |
| `area: backend` | Express API |
| `area: frontend` | Vite app |
| `area: ci` | Workflows and scripts |
| `difficulty: easy` | One file, under an hour |
| `difficulty: medium` | A few files, needs design decisions |
| `difficulty: hard` | Touches the game protocol or the money path |

## Questions

Open an issue with the `question` label.
