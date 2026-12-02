import { useEffect, useState } from "react";
import { Wallet, CheckCircle2, AlertTriangle } from "lucide-react";
import { motion } from "framer-motion";
import {
  getNetworkDetails,
  getPublicKey,
  isConnected,
  requestAccess,
} from "@stellar/freighter-api";
import { NETWORK_PASSPHRASE } from "../lib/contract";
import { networkMismatch } from "../lib/wallet-network";

const shorten = (address) =>
  address ? `${address.slice(0, 4)}…${address.slice(-4)}` : "";

const WalletButton = ({ address, onConnect }) => {
  const [hasFreighter, setHasFreighter] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    isConnected()
      .then((connected) => active && setHasFreighter(Boolean(connected)))
      .catch(() => active && setHasFreighter(false));
    return () => {
      active = false;
    };
  }, []);

  const connectWallet = async () => {
    setError("");
    try {
      const access = await requestAccess();
      const key = typeof access === "string" ? access : await getPublicKey();
      if (!key) throw new Error("Freighter did not return an address.");

      // Refuse a wallet on another network: signing would fail only after a roll.
      const details = await getNetworkDetails();
      const mismatch = networkMismatch(details?.networkPassphrase, NETWORK_PASSPHRASE);
      if (mismatch) throw new Error(mismatch);

      onConnect(key);
    } catch (e) {
      setError(e?.message || "Could not connect to Freighter.");
    }
  };

  if (hasFreighter === false) {
    return (
      <a
        href="https://www.freighter.app/"
        target="_blank"
        rel="noopener noreferrer"
        className="px-3 py-2.5 sm:px-6 sm:py-4 rounded-2xl font-black text-[10px] sm:text-xs uppercase tracking-widest bg-amber-400/10 text-amber-300 border border-amber-400/20 flex items-center gap-2 sm:gap-3"
      >
        <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5" />
        Install Freighter
      </a>
    );
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <motion.button
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        type="button"
        onClick={connectWallet}
        className={`px-3 py-2.5 sm:px-6 sm:py-4 rounded-2xl font-black text-[10px] sm:text-xs uppercase tracking-widest transition-all flex items-center gap-2 sm:gap-3 ${
          address
            ? "bg-secondary text-black shadow-lg shadow-secondary/20"
            : "bg-white/5 text-white border border-white/10 hover:bg-white/10 hover:border-white/20"
        }`}
      >
        {address ? (
          <>
            <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5" />
            <span className="font-mono">{shorten(address)}</span>
          </>
        ) : (
          <>
            <Wallet className="w-4 h-4 sm:w-5 sm:h-5" />
            Connect Freighter
          </>
        )}
      </motion.button>
      {error && (
        <p
          role="alert"
          className="text-[10px] font-bold text-rose-400 max-w-[220px] text-right"
        >
          {error}
        </p>
      )}
    </div>
  );
};

export default WalletButton;
