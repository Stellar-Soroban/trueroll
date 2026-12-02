import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Dices,
  History,
  TrendingUp,
  ShieldCheck,
  ArrowRight,
  Activity,
  AlertTriangle,
  ExternalLink,
} from "lucide-react";
import { signTransaction } from "@stellar/freighter-api";
import WalletButton from "./components/WalletButton";
import {
  describeGame,
  formatRefundWait,
  refundStatus,
  validateBetAmount,
} from "./lib/bet";
import {
  CONTRACT_ID,
  NETWORK_PASSPHRASE,
  commitHash,
  fromStroops,
  getGame,
  getHouseCommit,
  placeBet,
  randomSecret,
  refund,
  revealPlayer,
  toStroops,
} from "./lib/contract";
import { checkWalletNetwork } from "./lib/wallet-network";

const HISTORY_KEY = "trueroll:games";
const EXPLORER = "https://stellar.expert/explorer/testnet/contract/";
const DICE = [1, 2, 3, 4, 5, 6];

const readHistory = () => {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
  } catch {
    return [];
  }
};

const shortAddress = (address) =>
  address ? `${address.slice(0, 4)}…${address.slice(-4)}` : "";

const App = () => {
  const [address, setAddress] = useState(null);
  const [betAmount, setBetAmount] = useState(25);
  const [guess, setGuess] = useState(null);
  const [phase, setPhase] = useState("idle");
  const [error, setError] = useState("");
  const [game, setGame] = useState(null);
  const [houseCommit, setHouseCommit] = useState(null);
  const [houseCommitStatus, setHouseCommitStatus] = useState("loading");
  const [settled, setSettled] = useState([]);
  const pollRef = useRef(null);
  const diceRefs = useRef([]);

  const isRolling = phase === "placing" || phase === "revealing";

  const refreshGame = useCallback(async (gameId) => {
    const next = await getGame(gameId);
    setGame(next);
    return next;
  }, []);

  useEffect(() => {
    let active = true;
    getHouseCommit()
      .then((commit) => {
        if (!active) return;
        setHouseCommit(commit);
        setHouseCommitStatus(commit ? "ready" : "missing");
      })
      .catch(() => {
        if (!active) return;
        setHouseCommit(null);
        setHouseCommitStatus("missing");
      });
    return () => {
      active = false;
    };
  }, []);

  // Load every game this browser played and resolve its on-chain status,
  // staying in sync when another tab updates localStorage.
  useEffect(() => {
    let active = true;
    const loadHistory = () => {
      const ids = [...new Set(readHistory())];
      if (ids.length === 0) {
        if (active) setSettled([]);
        return;
      }
      Promise.all(ids.map((id) => getGame(id).catch(() => null)))
        .then((loaded) => {
          if (active) setSettled(loaded.filter(Boolean));
        })
        .catch(() => {});
    };

    loadHistory();

    const onStorage = (event) => {
      if (event.key !== HISTORY_KEY && event.key !== null) return;
      loadHistory();
    };
    window.addEventListener("storage", onStorage);

    return () => {
      active = false;
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Poll the contract while the house reveal is outstanding.
  useEffect(() => {
    if (phase !== "waiting" || !game) return undefined;
    pollRef.current = setInterval(async () => {
      try {
        const next = await refreshGame(game.id);
        if (next?.status === "Settled" || next?.status === "Refunded") {
          clearInterval(pollRef.current);
          setPhase("idle");
          setSettled((prev) => {
            const others = prev.filter((item) => item.id !== next.id);
            return [next, ...others].slice(0, 5);
          });
        }
      } catch {
        /* keep polling */
      }
    }, 5000);

    return () => clearInterval(pollRef.current);
  }, [phase, game, refreshGame]);

  // A wallet can switch networks mid-session: say so instead of "rejected".
  const signWithNetworkCheck = async (xdr, options) => {
    try {
      return await signTransaction(xdr, options);
    } catch (e) {
      const mismatch = await checkWalletNetwork(NETWORK_PASSPHRASE);
      if (mismatch) throw new Error(mismatch, { cause: e });
      throw e;
    }
  };

  const handleRoll = async () => {
    if (!guess || !address || isRolling) return;
    const bet = validateBetAmount(betAmount);
    if (!bet.ok) {
      setError(bet.error);
      return;
    }
    setError("");
    setPhase("placing");
    setGame(null);

    try {
      const secret = randomSecret();
      const commit = await commitHash(secret);
      const gameId = await placeBet({
        address,
        amountStroops: toStroops(betAmount),
        guess,
        commit,
        signTransaction: signWithNetworkCheck,
      });
      if (!gameId) throw new Error("The contract did not return a game id.");

      // The secret stays in memory only: it is spent by the reveal below, and
      // writing it to storage would leave the preimage readable on disk.
      localStorage.setItem(
        HISTORY_KEY,
        JSON.stringify([...new Set([gameId, ...readHistory()])].slice(0, 5)),
      );

      setPhase("revealing");
      await revealPlayer({
        address,
        gameId,
        secret,
        signTransaction: signWithNetworkCheck,
      });
      const next = await refreshGame(gameId);
      setGame(next);
      setPhase(
        next?.status === "Settled" || next?.status === "Refunded" ? "idle" : "waiting",
      );
    } catch (e) {
      setPhase("idle");
      setError(e?.message || "The transaction was rejected.");
    }
  };

  const handleRefund = async () => {
    if (!game || !address) return;
    setError("");
    try {
      await refund({
        address,
        gameId: game.id,
        signTransaction: signWithNetworkCheck,
      });
      const next = await refreshGame(game.id);
      setSettled((prev) =>
        [next, ...prev.filter((item) => item.id !== next.id)].slice(0, 5),
      );
      setPhase("idle");
    } catch (e) {
      setError(e?.message || "The refund was rejected.");
    }
  };

  const handleDiceKeyDown = (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const current = guess ? DICE.indexOf(guess) : 0;
    let next;

    if (step) {
      next = (current + step + DICE.length) % DICE.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = DICE.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    setGuess(DICE[next]);
    diceRefs.current[next]?.focus();
  };

  const result =
    game && (game.status === "Settled" || game.status === "Refunded")
      ? {
          id: game.id,
          roll: game.roll,
          guess: game.playerGuess,
          won: game.payout > 0,
          payout: fromStroops(game.payout),
        }
      : null;

  const stats = settled.reduce(
    (total, item) => {
      const wagered = fromStroops(item.betAmount);
      const won = item.payout > 0;
      return {
        wagered: total.wagered + wagered,
        profit: total.profit + (won ? fromStroops(item.payout) - wagered : -wagered),
        wins: total.wins + (won ? 1 : 0),
      };
    },
    { wagered: 0, profit: 0, wins: 0 },
  );

  const waitingForHouse = game?.status === "WaitingForHouseReveal";
  const refundInfo = waitingForHouse ? refundStatus(game) : null;
  const canPlay = Boolean(address && guess && houseCommit && !isRolling);

  return (
    <div className="min-h-screen relative overflow-hidden bg-canvas text-white font-sans selection:bg-primary/30">
      <div className="nebula" />
      <div className="aurora top-[-20%] left-[-10%] opacity-20" />
      <div className="aurora bottom-[-20%] right-[-10%] opacity-20" />

      {/* Modern Top Nav */}
      <nav className="w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 flex justify-between items-center gap-3 relative z-20">
        <motion.div
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          className="flex items-center gap-2 sm:gap-4 min-w-0"
        >
          <div className="w-10 h-10 sm:w-12 sm:h-12 shrink-0 bg-white rounded-2xl flex items-center justify-center shadow-[0_0_30px_rgba(255,255,255,0.2)]">
            <Dices className="text-black w-6 h-6 sm:w-7 sm:h-7" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-black tracking-tighter leading-none">
              TRUEROLL
            </h1>
            <span className="hidden sm:block text-[10px] text-secondary font-black uppercase tracking-[0.3em]">
              Stellar Testnet
            </span>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          className="flex items-center gap-3 sm:gap-6 shrink-0"
        >
          <a
            href={`${EXPLORER}${CONTRACT_ID}`}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden md:flex items-center gap-3 px-4 py-2 bg-white/5 rounded-full border border-white/5 hover:border-white/20 transition-colors"
          >
            <Activity className="w-4 h-4 text-secondary" />
            <span className="text-[10px] font-black text-secondary uppercase tracking-widest">
              {CONTRACT_ID ? shortAddress(CONTRACT_ID) : "No contract configured"}
            </span>
            <ExternalLink className="w-3 h-3 text-muted" />
          </a>
          <WalletButton address={address} onConnect={setAddress} />
        </motion.div>
      </nav>

      {/* Main Content Area */}
      <main className="w-full max-w-7xl mx-auto px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 mt-6 pb-20 relative z-10">
        {/* Left Column: Game Control */}
        <div className="lg:col-span-8 space-y-8">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="stage p-12 flex flex-col items-center"
          >
            <div className="w-full flex justify-between items-start mb-12">
              <div>
                <h2 className="text-4xl md:text-5xl font-black mb-2 tracking-tighter">
                  Predict & Roll
                </h2>
                <p className="text-muted text-base md:text-lg font-medium">
                  Commit a secret, then the house reveals its own
                </p>
                {!guess && (
                  <p className="text-secondary text-sm font-medium mt-2 animate-pulse">
                    ↓ Select a number below to continue
                  </p>
                )}
              </div>
              <div className="hidden md:flex gap-3">
                <div
                  className="w-12 h-12 rounded-2xl bg-white/5 flex items-center justify-center border border-white/10 hover:border-white/20 transition-all cursor-help group"
                  title="Roll = (sha256(player secret) XOR sha256(house secret)) % 6 + 1. Both secrets are committed before the roll."
                >
                  <ShieldCheck className="w-6 h-6 text-secondary group-hover:scale-110 transition-transform" />
                </div>
              </div>
            </div>

            {/* Central Dice Stage */}
            <div className="relative mb-16 h-40 md:h-48 flex items-center justify-center">
              <AnimatePresence mode="wait">
                {isRolling ? (
                  <motion.div
                    key="rolling"
                    animate={{ rotate: 360, scale: [1, 1.1, 1] }}
                    transition={{
                      repeat: Infinity,
                      duration: 0.6,
                      ease: "linear",
                    }}
                    className="w-32 h-32 md:w-40 md:h-40 rounded-[32px] border-4 border-dashed border-primary/40 flex items-center justify-center bg-primary/10"
                  >
                    <Dices className="w-16 h-16 md:w-20 md:h-20 text-primary loading-dice" />
                  </motion.div>
                ) : result ? (
                  <motion.div
                    key="result"
                    initial={{ scale: 0, rotate: -200 }}
                    animate={{ scale: 1, rotate: 0 }}
                    className={`w-32 h-32 md:w-40 md:h-40 rounded-[32px] bg-white text-black flex flex-col items-center justify-center shadow-[0_0_100px_rgba(255,255,255,0.3)] ${
                      result.won ? "success-pulse" : ""
                    }`}
                  >
                    <span className="text-5xl md:text-7xl font-black">
                      {result.roll || "–"}
                    </span>
                    <span
                      className={`text-[10px] font-black uppercase tracking-[0.2em] mt-1 ${
                        result.won ? "text-green-600" : "text-red-500"
                      }`}
                    >
                      {game.status === "Refunded"
                        ? "Refunded"
                        : result.won
                          ? "Winner!"
                          : "Try Again"}
                    </span>
                  </motion.div>
                ) : waitingForHouse ? (
                  <motion.div
                    key="waiting"
                    animate={{ opacity: [0.4, 1, 0.4] }}
                    transition={{ repeat: Infinity, duration: 2 }}
                    className="w-32 h-32 md:w-40 md:h-40 rounded-[32px] border-2 border-dashed border-secondary/40 flex flex-col items-center justify-center gap-2 bg-secondary/5"
                  >
                    <Dices className="w-12 h-12 text-secondary" />
                    <span className="text-[9px] font-black uppercase tracking-widest text-secondary">
                      House reveal
                    </span>
                  </motion.div>
                ) : (
                  <motion.div
                    key="idle"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="w-32 h-32 md:w-40 md:h-40 rounded-[32px] border-2 border-white/10 flex items-center justify-center bg-white/3"
                  >
                    <Dices className="w-16 h-16 md:w-20 md:h-20 text-white/10" />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Selection Grid */}
            <div
              className="dice-grid mb-10"
              role="radiogroup"
              aria-label="Pick a number from 1 to 6"
              onKeyDown={handleDiceKeyDown}
            >
              {DICE.map((num, index) => (
                <button
                  key={num}
                  ref={(node) => {
                    diceRefs.current[index] = node;
                  }}
                  type="button"
                  role="radio"
                  onClick={() => setGuess(num)}
                  disabled={isRolling}
                  tabIndex={guess === num || (!guess && num === 1) ? 0 : -1}
                  className={`dice-option ${guess === num ? "selected" : ""} focus-visible`}
                  aria-label={`Select number ${num}`}
                  aria-checked={guess === num}
                >
                  {num}
                </button>
              ))}
            </div>

            {guess && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-center mb-8"
              >
                <p className="text-secondary text-sm font-medium">
                  You selected <span className="text-white font-bold">{guess}</span> •
                  Ready to play!
                </p>
              </motion.div>
            )}

            {/* Betting Controls */}
            <div className="w-full max-w-xl space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
                <div className="metric">
                  <div className="text-[10px] font-black text-muted uppercase tracking-widest mb-3">
                    Bet Amount
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <span className="text-3xl md:text-4xl font-black tracking-tighter">
                      {betAmount}{" "}
                      <span className="text-sm font-bold text-muted">XLM</span>
                    </span>
                    <div className="flex gap-2">
                      {[10, 25, 50, 100].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setBetAmount(v)}
                          className={`px-3 py-1.5 rounded-lg text-[10px] font-black border transition-all focus-visible ${
                            betAmount === v
                              ? "bg-white text-black border-white"
                              : "bg-white/5 border-white/5 text-muted hover:border-white/20 hover:bg-white/10"
                          }`}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="metric">
                  <div className="text-[10px] font-black text-muted uppercase tracking-widest mb-3">
                    Potential Payout
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl md:text-4xl font-black text-primary tracking-tighter">
                      {betAmount * 5}
                    </span>
                    <span className="text-sm font-bold text-muted">XLM</span>
                  </div>
                  <div className="text-[10px] text-secondary font-medium mt-1">
                    5.0x multiplier
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleRoll}
                disabled={!canPlay}
                className="cta-button w-full focus-visible text-base md:text-lg disabled:opacity-50"
              >
                {phase === "placing" ? (
                  <>
                    <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin" />
                    ESCROWING YOUR BET...
                  </>
                ) : phase === "revealing" ? (
                  <>
                    <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin" />
                    REVEALING YOUR SECRET...
                  </>
                ) : waitingForHouse ? (
                  <>
                    <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin" />
                    WAITING FOR HOUSE REVEAL
                  </>
                ) : address ? (
                  guess ? (
                    houseCommitStatus === "loading" ? (
                      "CHECKING THE HOUSE COMMITMENT…"
                    ) : houseCommit ? (
                      `ROLL FOR ${betAmount * 5} XLM`
                    ) : (
                      "HOUSE IS NOT COMMITTED YET"
                    )
                  ) : (
                    "SELECT A NUMBER FIRST"
                  )
                ) : (
                  "CONNECT WALLET TO PLAY"
                )}
                {!isRolling && canPlay && <ArrowRight className="w-5 h-5" />}
              </button>

              {error && (
                <p role="alert" className="text-center text-xs font-bold text-rose-400">
                  {error}
                </p>
              )}

              {/* Screen readers hear the result; the dice card is visual only. */}
              <p className="sr-only" role="status" aria-live="polite">
                {describeGame(game)}
              </p>

              {waitingForHouse && (
                <div className="text-center space-y-2">
                  <p className="text-[10px] text-muted font-medium">
                    Your secret is on chain and the house secret was committed before you
                    bet. The house bot settles games on a schedule; you can reclaim the
                    bet once 24 hours have passed.
                  </p>
                  {refundInfo.eligible ? (
                    <button
                      type="button"
                      onClick={handleRefund}
                      className="text-[10px] font-black uppercase tracking-widest text-secondary hover:underline"
                    >
                      Claim refund
                    </button>
                  ) : (
                    <p className="text-[10px] font-bold text-muted">
                      Refund available in {formatRefundWait(refundInfo.remainingMs)}
                    </p>
                  )}
                </div>
              )}

              {address && guess && !waitingForHouse && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="text-center text-[10px] text-muted font-medium"
                >
                  Commit-reveal on Soroban • Escrow held by the contract • Payout 5x
                </motion.div>
              )}
            </div>
          </motion.div>
        </div>

        {/* Right Column: Performance & History */}
        <div className="lg:col-span-4 space-y-8">
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            className="metric"
          >
            <div className="flex justify-between items-center mb-6">
              <span className="text-xs font-black text-muted uppercase tracking-[0.2em]">
                Live Profit
              </span>
              <TrendingUp className="w-4 h-4 text-secondary" />
            </div>
            <div className="flex items-baseline gap-3">
              <span
                className={`text-5xl font-black tracking-tighter ${stats.profit >= 0 ? "text-white" : "text-rose-500"}`}
              >
                {stats.profit >= 0 ? "+" : ""}
                {stats.profit.toFixed(2)}
              </span>
              <span className="text-sm font-bold text-muted">XLM</span>
            </div>
            <p className="text-[10px] text-muted font-medium mt-2">
              {stats.wins} win{stats.wins === 1 ? "" : "s"} from {settled.length} settled
              game{settled.length === 1 ? "" : "s"} in this browser
            </p>
          </motion.div>

          {/* History Feed */}
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.1 }}
            className="stage p-8 flex-grow"
          >
            <div className="flex items-center justify-between mb-8">
              <div className="flex items-center gap-3">
                <History className="w-5 h-5 text-primary" />
                <h3 className="text-lg font-black tracking-tighter">ROLL FEED</h3>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse" />
                <span className="text-[10px] font-black text-muted uppercase tracking-widest">
                  On chain
                </span>
              </div>
            </div>

            <div className="space-y-4">
              <AnimatePresence initial={false}>
                {settled.length === 0 ? (
                  <div className="text-center py-20 opacity-10">
                    <History className="w-16 h-16 mx-auto mb-4" />
                    <p className="text-sm font-black tracking-widest">
                      AWAITING ACTIVITY
                    </p>
                  </div>
                ) : (
                  settled.map((item) => {
                    const wagered = fromStroops(item.betAmount);
                    const won = item.payout > 0;
                    return (
                      <motion.div
                        key={item.id}
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        className="flex items-center justify-between p-5 rounded-2xl bg-white/2 border border-white/5 hover:bg-white/5 transition-all"
                      >
                        <div className="flex items-center gap-4">
                          <div
                            className={`w-12 h-12 rounded-xl flex items-center justify-center text-xl font-black ${won ? "bg-white text-black" : "bg-white/5 text-muted"}`}
                          >
                            {item.roll || "–"}
                          </div>
                          <div>
                            <p className="text-[10px] font-black text-muted uppercase tracking-widest">
                              GUESS {item.playerGuess} • #{item.id}
                            </p>
                            <p className="text-[10px] font-bold opacity-30 font-mono">
                              {shortAddress(item.player)} · {item.status}
                            </p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p
                            className={`text-sm font-black ${won ? "text-secondary" : "text-muted"}`}
                          >
                            {won
                              ? `+${fromStroops(item.payout)} XLM`
                              : item.status === "Refunded"
                                ? "refunded"
                                : `-${wagered} XLM`}
                          </p>
                        </div>
                      </motion.div>
                    );
                  })
                )}
              </AnimatePresence>
            </div>
          </motion.div>

          {houseCommitStatus === "loading" && (
            <p className="flex items-center gap-2 text-[10px] font-bold text-muted">
              <span className="w-3 h-3 rounded-full border-2 border-current border-t-transparent animate-spin" />
              Checking the house commitment…
            </p>
          )}

          {houseCommitStatus === "missing" && (
            <p className="flex items-start gap-2 text-[10px] font-bold text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              The house has not committed a secret yet, so betting is paused.
            </p>
          )}
        </div>
      </main>

      <footer className="w-full max-w-7xl mx-auto px-4 sm:px-6 py-12 flex flex-col md:flex-row flex-wrap justify-between items-start md:items-center gap-4 md:gap-6 opacity-20 hover:opacity-50 transition-opacity">
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-start sm:items-center gap-3 sm:gap-4 md:gap-8 text-[10px] font-black uppercase tracking-[0.2em]">
          <span>Soroban Engine</span>
          <span>Verified Contract</span>
          <span>Open Protocol</span>
        </div>
        <p className="text-[10px] font-black uppercase tracking-[0.2em]">
          TRUEROLL © 2026
        </p>
      </footer>
    </div>
  );
};

export default App;
