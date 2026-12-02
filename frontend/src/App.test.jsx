import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";

const mockGetGame = vi.fn();

vi.mock("@stellar/freighter-api", () => ({
  isConnected: vi.fn(async () => true),
  requestAccess: vi.fn(),
  getPublicKey: vi.fn(),
  signTransaction: vi.fn(),
}));

vi.mock("./lib/contract", () => ({
  CONTRACT_ID: "CTEST",
  commitHash: vi.fn(),
  fromStroops: (v) => String(Number(v) / 10_000_000),
  getGame: (...args) => mockGetGame(...args),
  getHouseCommit: vi.fn(async () => null),
  placeBet: vi.fn(),
  randomSecret: vi.fn(),
  refund: vi.fn(),
  revealPlayer: vi.fn(),
  toStroops: (v) => v * 10_000_000,
}));

import App from "./App";

describe("App cross-tab history sync", () => {
  beforeEach(() => {
    localStorage.clear();
    mockGetGame.mockReset();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("refreshes settled games on storage events for trueroll:games and ignores other keys", async () => {
    mockGetGame.mockImplementation(async (id) => ({
      id,
      guess: 3,
      roll: 3,
      bet: 100_000_000,
      payout: 500_000_000,
      status: "Settled",
    }));

    const { unmount } = render(<App />);

    // Unrelated key should not trigger a history lookup
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: "other:key" }));
    });
    expect(mockGetGame).not.toHaveBeenCalled();

    // Another tab writes game 42 (and duplicate) into localStorage
    localStorage.setItem("trueroll:games", JSON.stringify([42, 42]));
    await act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "trueroll:games",
          newValue: JSON.stringify([42, 42]),
        }),
      );
    });

    await waitFor(() => {
      expect(mockGetGame).toHaveBeenCalledTimes(1);
      expect(mockGetGame).toHaveBeenCalledWith(42);
    });
    expect(await screen.findByText(/#42/)).toBeInTheDocument();

    // Clearing storage (key: null) does not crash and clears the feed
    localStorage.clear();
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    });
    await waitFor(() => {
      expect(screen.queryByText(/#42/)).not.toBeInTheDocument();
    });

    // Listener is removed on unmount
    mockGetGame.mockClear();
    unmount();
    localStorage.setItem("trueroll:games", JSON.stringify([99]));
    window.dispatchEvent(new StorageEvent("storage", { key: "trueroll:games" }));
    expect(mockGetGame).not.toHaveBeenCalled();
  });
});
