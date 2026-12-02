// Deploys the TrueRoll contract to Stellar testnet and prints what the app and
// the house bot need.
//
//   node scripts/deploy-testnet.mjs [--dry-run] [--bankroll XLM] [--fresh]
//                                   [--write-env [--force]]
//
// Uses TRUEROLL_SECRET for the deployer and TRUEROLL_HOUSE_SECRET for the house
// if they are set. Otherwise it generates throwaway keys and funds them with
// friendbot. The house secret is printed once so it can be stored as a GitHub
// secret; it is never written to disk.
//
// The salt defaults to zero so a rerun with the same deployer reuses the same
// contract address and skips the existing deployment. TRUEROLL_SALT overrides
// it; --fresh generates a random salt for a brand new contract. The bankroll
// defaults to 5000 XLM and can be set with --bankroll or
// TRUEROLL_BANKROLL_XLM.
import crypto from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  hash,
  xdr,
} from "@stellar/stellar-sdk";

const RPC_URL =
  process.env.TRUEROLL_RPC_URL ?? "https://soroban-testnet.stellar.org";
const WASM_PATH =
  process.env.TRUEROLL_WASM ??
  "contract/target/wasm32v1-none/release/trueroll_contract.wasm";
const ENV_PATH = "frontend/.env.local";
const DEFAULT_BANKROLL_XLM = 5000;
// Read-only simulations never sign, so the source just needs a valid shape.
const DUMMY_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const FRESH = args.includes("--fresh");
const WRITE_ENV = args.includes("--write-env");
const FORCE = args.includes("--force");
const BANKROLL_XLM = Number(
  flagValue("--bankroll") ?? process.env.TRUEROLL_BANKROLL_XLM ?? DEFAULT_BANKROLL_XLM,
);

const server = new rpc.Server(RPC_URL);

function flagValue(name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function parseSalt(value) {
  if (!value) return Buffer.alloc(32);
  const salt = Buffer.from(value, "hex");
  if (salt.length !== 32) {
    throw new Error("TRUEROLL_SALT must be 64 hex characters");
  }
  return salt;
}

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

// Contract id for a source-account deployment, so an existing deploy can be
// detected without submitting a transaction.
function contractIdFor(publicKey, wasmHash, salt) {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(Networks.TESTNET)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: Address.fromString(publicKey).toScAddress(),
          salt,
        }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

async function isDeployed(contractId) {
  const tx = new TransactionBuilder(new Account(DUMMY_SOURCE, "0"), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(contractId).call("get_house"))
    .setTimeout(30)
    .build();
  const simulation = await server.simulateTransaction(tx);
  return rpc.Api.isSimulationSuccess(simulation);
}

function writeEnv(contractId) {
  if (existsSync(ENV_PATH) && !FORCE) {
    throw new Error(`${ENV_PATH} already exists; pass --force to overwrite it`);
  }
  const env = [
    `VITE_CONTRACT_ID=${contractId}`,
    `VITE_SOROBAN_RPC_URL=${RPC_URL}`,
    "VITE_NETWORK_PASSPHRASE=Test SDF Network ; September 2015",
    "",
  ].join("\n");
  writeFileSync(ENV_PATH, env);
  console.log(`wrote ${ENV_PATH}`);
}

function printSummary(contractId, house) {
  console.log("\nStore these as repository secrets for the house bot:");
  console.log(`CONTRACT_ID=${contractId}`);
  if (process.env.TRUEROLL_HOUSE_SECRET) {
    console.log("HOUSE_SECRET=<from TRUEROLL_HOUSE_SECRET>");
  } else if (house) {
    console.log(`HOUSE_SECRET=${house.secret()}`);
  }
  console.log(`STELLAR_RPC_URL=${RPC_URL}`);
}

async function main() {
  if (!Number.isFinite(BANKROLL_XLM) || BANKROLL_XLM <= 0) {
    throw new Error("bankroll must be a positive amount of XLM");
  }
  if (!existsSync(WASM_PATH)) {
    throw new Error(
      `missing ${WASM_PATH} - build it with cargo build --target wasm32v1-none --release`,
    );
  }

  const salt = FRESH ? crypto.randomBytes(32) : parseSalt(process.env.TRUEROLL_SALT);
  const wasm = readFileSync(WASM_PATH);

  const source = process.env.TRUEROLL_SECRET
    ? Keypair.fromSecret(process.env.TRUEROLL_SECRET)
    : Keypair.random();
  const house = process.env.TRUEROLL_HOUSE_SECRET
    ? Keypair.fromSecret(process.env.TRUEROLL_HOUSE_SECRET)
    : Keypair.random();
  if (!DRY_RUN) {
    if (!process.env.TRUEROLL_SECRET) {
      await fundWithFriendbot(source.publicKey());
    }
    if (!process.env.TRUEROLL_HOUSE_SECRET) {
      await fundWithFriendbot(house.publicKey());
    }
  }
  console.log(`deployer ${source.publicKey()}`);
  console.log(`house ${house.publicKey()}`);

  const wasmHash = hash(wasm);
  const contractId = contractIdFor(source.publicKey(), wasmHash, salt);
  const existing = FRESH ? false : await isDeployed(contractId);

  if (DRY_RUN) {
    console.log(`dry run: no transactions will be sent for ${WASM_PATH} (${wasm.length} bytes)`);
    if (existing) {
      console.log(
        `contract ${contractId} is already deployed; would skip upload, create, initialize and funding`,
      );
    } else {
      console.log(`would upload the wasm and create contract ${contractId}`);
      console.log(`would initialize it and fund it with ${BANKROLL_XLM} XLM`);
    }
    if (WRITE_ENV) console.log(`would write ${ENV_PATH}`);
    return;
  }

  const houseAddress = Address.fromString(house.publicKey());
  const nativeSac = Asset.native().contractId(Networks.TESTNET);
  const tokenAddress = Address.fromString(nativeSac);

  if (existing) {
    console.log(
      `contract ${contractId} already deployed; skipping upload, create, initialize and funding`,
    );
  } else {
    await submit(
      source,
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeUploadContractWasm(wasm),
        auth: [],
      }),
    );
    console.log("wasm uploaded");

    const created = await submit(
      source,
      Operation.createCustomContract({
        address: Address.fromString(source.publicKey()),
        wasmHash,
        salt,
      }),
    );

    // Protocol 23 returns the new contract address as the operation's return value.
    const rawReturn = created.returnValue;
    const scVal =
      typeof rawReturn === "string"
        ? xdr.ScVal.fromXDR(rawReturn, "base64")
        : rawReturn;
    const createdId = Address.fromScVal(scVal).toString();
    if (createdId !== contractId) {
      throw new Error(`created ${createdId}, expected ${contractId}`);
    }
    console.log(`contract ${contractId}`);

    const contract = new Contract(contractId);
    await submit(
      house,
      contract.call("initialize", houseAddress.toScVal(), tokenAddress.toScVal()),
    );
    console.log("initialized");

    // Bankroll the contract so winning bets can be paid out.
    await submit(
      source,
      new Contract(nativeSac).call(
        "transfer",
        Address.fromString(source.publicKey()).toScVal(),
        Address.fromString(contractId).toScVal(),
        nativeToScVal(BANKROLL_XLM * 10_000_000, { type: "i128" }),
      ),
    );
    console.log(`funded the contract with ${BANKROLL_XLM} XLM`);
  }

  if (WRITE_ENV) writeEnv(contractId);

  printSummary(contractId, house);
}

if (args.includes("--help") || args.includes("-h")) {
  console.log(
    "Usage: node scripts/deploy-testnet.mjs [--dry-run] [--bankroll XLM] [--fresh] [--write-env [--force]]",
  );
  console.log(
    "Env: TRUEROLL_SECRET, TRUEROLL_HOUSE_SECRET, TRUEROLL_SALT, TRUEROLL_BANKROLL_XLM, TRUEROLL_RPC_URL, TRUEROLL_WASM",
  );
} else {
  main().catch((error) => {
    console.error(error.message ?? error);
    process.exitCode = 1;
  });
}
