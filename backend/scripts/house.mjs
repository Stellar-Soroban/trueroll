#!/usr/bin/env node
// House bot: rotates the house commitment and settles games whose player has
// already revealed. Secrets are derived from HOUSE_SECRET, so no state has to be
// stored between runs.
//
//   HOUSE_SECRET=S... CONTRACT_ID=C... node scripts/house.mjs
import crypto from "node:crypto";
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";

const RPC_URL = process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
const PASSPHRASE = Networks.TESTNET;
const CONTRACT_ID = process.env.CONTRACT_ID || "";
const HOUSE_SECRET = process.env.HOUSE_SECRET || "";
const MAX_INDEX = 400;
const WAITING_FOR_HOUSE = 1;
const MAX_COMMIT_AGE_SECS = Number(
  process.env.HOUSE_COMMIT_MAX_AGE_SECS || 3600,
);

const server = new rpc.Server(RPC_URL);
const contract = new Contract(CONTRACT_ID);

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest();

const secretFor = (index) => sha256(`${HOUSE_SECRET}:${index}`);
const commitFor = (index) => sha256(secretFor(index));

const u64 = (value) => nativeToScVal(BigInt(value), { type: "u64" });
const bytes32 = (bytes) => xdr.ScVal.scvBytes(bytes);

async function simulate(func, params = []) {
  const tx = new TransactionBuilder(
    new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0"),
    { fee: BASE_FEE, networkPassphrase: PASSPHRASE },
  )
    .addOperation(contract.call(func, ...params))
    .setTimeout(30)
    .build();
  const simulation = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(simulation)) return undefined;
  const retval = simulation.result?.retval;
  return retval ? scValToNative(retval) : undefined;
}

const STATUSES = ["WaitingForPlayerReveal", "WaitingForHouseReveal", "Settled", "Refunded"];

const toHex = (value) => {
  if (!value) return null;
  const bytes =
    value instanceof Uint8Array
      ? value
      : Array.isArray(value)
        ? Uint8Array.from(value)
        : Uint8Array.from(Object.values(value));
  return Buffer.from(bytes).toString("hex");
};

async function submit(keypair, func, params = []) {
  const account = await server.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: PASSPHRASE,
  })
    .addOperation(contract.call(func, ...params))
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keypair);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`${func} rejected: ${JSON.stringify(sent.errorResult ?? sent)}`);
  }
  const result = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`${func} failed with status ${result.status} (${sent.hash})`);
  }
  console.log(`${func} ok: ${sent.hash}`);
  return result;
}

// Newest HouseCommitted event age, or a message when the commitment is stale.
async function staleCommitment() {
  const latest = await server.getLatestLedger();
  // Ledgers close about every five seconds; scan twice the allowed age.
  const window = Math.ceil((MAX_COMMIT_AGE_SECS * 2) / 5);
  const startLedger = Math.max(1, latest.sequence - window);
  const { events } = await server.getEvents({
    startLedger,
    limit: 1000,
    filters: [{ type: "contract", contractIds: [CONTRACT_ID] }],
  });

  let committedAt = 0;
  for (const event of events) {
    const name = String(scValToNative(event.topic[0]) ?? "");
    if (name !== "house_committed") continue;
    committedAt = Math.max(committedAt, Date.parse(event.ledgerClosedAt));
  }

  const limit = `${MAX_COMMIT_AGE_SECS}s`;
  if (!committedAt) {
    return `house commitment is older than ${limit}; no HouseCommitted event in the last ${window} ledgers`;
  }
  const age = Math.floor((Date.now() - committedAt) / 1000);
  return age > MAX_COMMIT_AGE_SECS
    ? `house commitment is ${age}s old (limit ${limit})`
    : null;
}

async function main() {
  if (!CONTRACT_ID) throw new Error("CONTRACT_ID is required");
  if (!HOUSE_SECRET) throw new Error("HOUSE_SECRET is required");
  const keypair = Keypair.fromSecret(HOUSE_SECRET);
  const house = new Address(keypair.publicKey()).toScVal();

  // Every commitment the bot could have made, newest first.
  const secrets = new Map();
  for (let index = MAX_INDEX; index >= 0; index -= 1) {
    secrets.set(commitFor(index).toString("hex"), { index, secret: secretFor(index) });
  }

  const current = toHex(await simulate("get_house_commit"));
  if (!current) {
    await submit(keypair, "house_commit", [house, bytes32(commitFor(0))]);
    console.log("committed index 0; players can bet now");
    return;
  }

  // Check before rotating, while the old commitment is still the current one.
  let stale = null;
  try {
    stale = await staleCommitment();
  } catch (error) {
    console.warn(`staleness check skipped: ${error.message}`);
  }

  const count = Number(await simulate("get_game_count"));
  let revealed = 0;
  for (let id = 1; id <= count; id += 1) {
    const game = await simulate("get_game", [u64(id)]);
    if (!game) continue;
    const status = Array.isArray(game.status) ? game.status[0] : STATUSES[Number(game.status)];
    if (status !== STATUSES[WAITING_FOR_HOUSE]) continue;
    const entry = secrets.get(toHex(game.house_commit));
    if (!entry) {
      console.warn(`game ${id} uses an unknown house commitment; skipping`);
      continue;
    }
    await submit(keypair, "reveal_house", [
      house,
      u64(id),
      bytes32(entry.secret),
    ]);
    revealed += 1;
  }

  const currentEntry = secrets.get(current);
  if (currentEntry.index >= MAX_INDEX) {
    throw new Error("commitment index exhausted; raise MAX_INDEX");
  }
  // Rotate so the secret that just became public is never used for new bets.
  await submit(keypair, "house_commit", [
    house,
    bytes32(commitFor(currentEntry.index + 1)),
  ]);
  console.log(`revealed ${revealed} game(s); committed index ${currentEntry.index + 1}`);
  // The commitment is fresh again now, but still alert on the stale run.
  if (stale) throw new Error(stale);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
