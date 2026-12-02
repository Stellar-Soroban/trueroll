import { Networks } from "@stellar/stellar-sdk";
import { getNetworkDetails } from "@stellar/freighter-api";

const LABELS = {
  [Networks.PUBLIC]: "Mainnet",
  [Networks.TESTNET]: "Testnet",
  [Networks.FUTURENET]: "Futurenet",
};

export const networkLabel = (passphrase) =>
  LABELS[passphrase] || passphrase || "an unknown network";

/** Explain a wallet/network mismatch, or null when the wallet can sign. */
export function networkMismatch(passphrase, expectedPassphrase) {
  if (!passphrase || passphrase === expectedPassphrase) return null;
  return `Freighter is connected to ${networkLabel(passphrase)}, but TrueRoll runs on ${networkLabel(
    expectedPassphrase,
  )}. Switch Freighter to ${networkLabel(expectedPassphrase)} and reconnect.`;
}

/** Re-read the wallet network, for use after a signature fails mid-session. */
export async function checkWalletNetwork(expectedPassphrase) {
  try {
    const details = await getNetworkDetails();
    return networkMismatch(details?.networkPassphrase, expectedPassphrase);
  } catch {
    return null;
  }
}
