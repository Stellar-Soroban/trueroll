#!/usr/bin/env node
// Deploys the built contract to testnet with throwaway keys and exercises one
// full game, so a broken deploy fails in CI instead of on the manual script.
//
//   node scripts/smoke-testnet.mjs
//
// The contract refuses refunds for 24 hours, so the smoke places a second bet
// and asserts that refund is still rejected instead of waiting a day.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import crypto from "node:crypto";
import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  hash,
  xdr,
} from "@stellar/stellar-sdk";

const RPC_URL =
  process.env.TRUEROLL_RPC_URL ?? "https://soroban-testnet.stellar.org";
const WASM_PATH =
  process.env.TRUEROLL_WASM ??
  "../contract/target/wasm32v1-none/release/trueroll_contract.wasm";
const MIN_BET = 1_000_000;
const GUESS = 3;

const server = new rpc.Server(RPC_URL);
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest();
const u32 = (value) => nativeToScVal(value, { type: "u32" });

async function submit(source, operation) {
  const account = await server.getAccount(source.publicKey());
  let tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(operation)
    .setTimeout(60)
    .build();

  tx = await server.prepareTransaction(tx);
  tx.sign(source);

  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") {
    throw new Error(`submit failed: ${JSON.stringify(sent.errorResult)}`);
  }

  const final = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`transaction ${sent.hash} finished as ${final.status}`);
  }
  return final;
}

async function fundWithFriendbot(publicKey) {
  const response = await fetch(
    `https://friendbot.stellar.org/?addr=${publicKey}`,
  );
  if (!response.ok) throw new Error(`friendbot failed: ${response.status}`);
}

const returnValue = (result) =>
  typeof result.returnValue === "string"
    ? xdr.ScVal.fromXDR(result.returnValue, "base64")
    : result.returnValue;

async function main() {
  if (!existsSync(WASM_PATH)) {
    throw new Error(`missing ${WASM_PATH} - build the wasm release first`);
  }

  const wasm = readFileSync(WASM_PATH);
  const deployer = Keypair.random();
  const house = Keypair.random();
  const player = Keypair.random();

  for (const keypair of [deployer, house, player]) {
    await fundWithFriendbot(keypair.publicKey());
  }
  console.log(`deployer ${deployer.publicKey()}`);
  console.log(`house ${house.publicKey()}`);
  console.log(`player ${player.publicKey()}`);

  await submit(
    deployer,
    Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeUploadContractWasm(wasm),
      auth: [],
    }),
  );
  console.log("wasm uploaded");

  const created = await submit(
    deployer,
    Operation.createCustomContract({
      address: Address.fromString(deployer.publicKey()),
      wasmHash: hash(wasm),
      salt: crypto.randomBytes(32),
    }),
  );
  const contractId = Address.fromScVal(returnValue(created)).toString();
  console.log(`contract ${contractId}`);

  const contract = new Contract(contractId);
  const nativeSac = Asset.native().contractId(Networks.TESTNET);
  const houseAddress = Address.fromString(house.publicKey());
  const playerAddress = Address.fromString(player.publicKey());

  await submit(
    house,
    contract.call(
      "initialize",
      houseAddress.toScVal(),
      Address.fromString(nativeSac).toScVal(),
    ),
  );
  console.log("initialized");

  const houseSecret = crypto.randomBytes(32);
  await submit(
    house,
    contract.call("house_commit", houseAddress.toScVal(), xdr.ScVal.scvBytes(hash(houseSecret))),
  );
  console.log("house committed");

  const placeBet = async (secret) =>
    Number(
      scValToNative(
        returnValue(
          await submit(
            player,
            contract.call(
              "place_bet",
              playerAddress.toScVal(),
              nativeToScVal(MIN_BET, { type: "i128" }),
              u32(GUESS),
              xdr.ScVal.scvBytes(hash(secret)),
            ),
          ),
        ),
      ),
    );

  const playerSecret = crypto.randomBytes(32);
  const gameId = await placeBet(playerSecret);
  console.log(`placed bet for game ${gameId}`);

  await submit(
    player,
    contract.call(
      "reveal_player",
      playerAddress.toScVal(),
      nativeToScVal(BigInt(gameId), { type: "u64" }),
      xdr.ScVal.scvBytes(playerSecret),
    ),
  );
  console.log("player revealed");

  await submit(
    house,
    contract.call(
      "reveal_house",
      houseAddress.toScVal(),
      nativeToScVal(BigInt(gameId), { type: "u64" }),
      xdr.ScVal.scvBytes(houseSecret),
    ),
  );
  console.log(`house revealed; game ${gameId} settled`);

  // A second bet proves the 24h refund guard still rejects an early refund.
  const pendingId = await placeBet(crypto.randomBytes(32));
  const refundTx = new TransactionBuilder(
    await server.getAccount(player.publicKey()),
    { fee: BASE_FEE, networkPassphrase: Networks.TESTNET },
  )
    .addOperation(
      contract.call(
        "refund",
        playerAddress.toScVal(),
        nativeToScVal(BigInt(pendingId), { type: "u64" }),
      ),
    )
    .setTimeout(30)
    .build();
  const refund = await server.simulateTransaction(refundTx);
  if (rpc.Api.isSimulationSuccess(refund)) {
    throw new Error(`refund for game ${pendingId} succeeded before 24 hours`);
  }
  console.log(`refund for game ${pendingId} correctly refused until the 24h window`);

  console.log(`\nsmoke ok: ${contractId}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### Testnet smoke\n\n- Contract: \`${contractId}\`\n- Game ${gameId}: placed, revealed, settled\n- Game ${pendingId}: refund refused before the 24h window\n`,
    );
  }
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exitCode = 1;
});
