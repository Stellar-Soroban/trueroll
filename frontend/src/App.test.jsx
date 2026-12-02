import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockGetGame, mockGetHouseCommit } = vi.hoisted(() => ({
  mockGetGame: vi.fn(),
  mockGetHouseCommit: vi.fn(),
}));

vi.mock("@stellar/freighter-api", () => ({
  isConnected: vi.fn(async () => true),
  requestAccess: vi.fn(),
  getPublicKey: vi.fn(),
  getNetworkDetails: vi.fn(async () => ({
    networkPassphrase: "Test SDF Network ; September 2015",
  })),
  signTransaction: vi.fn(),
}));

vi.mock("./lib/contract", () => ({
  CONTRACT_ID: "CTEST",
  NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  commitHash: vi.fn(),
  fromStroops: (v) => String(Number(v) / 10_000_000),
  getGame: mockGetGame,
  getHouseCommit: mockGetHouseCommit,
  placeBet: vi.fn(),
  randomSecret: vi.fn(),
  refund: vi.fn(),
  revealPlayer: vi.fn(),
  toStroops: (v) => v * 10_000_000,
}));

import App from "./App";
import * as contract from "./lib/contract";
import * as freighter from "@stellar/freighter-api";

const ADDRESS = "GABC2345678901234567890123456789012345678901234567890ABCDEFG";

describe("App house commitment loading", () => {
  let resolveCommit;

  beforeEach(() => {
    localStorage.clear();
    mockGetHouseCommit.mockReset();
    mockGetHouseCommit.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCommit = resolve;
        }),
    );
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("shows loading until the commitment read resolves empty, then warns", async () => {
    render(<App />);

    expect(await screen.findByText(/checking the house commitment/i)).toBeInTheDocument();
    expect(screen.queryByText(/has not committed a secret yet/i)).not.toBeInTheDocument();

    await act(async () => {
      resolveCommit(null);
    });

    expect(
      await screen.findByText(/has not committed a secret yet/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/checking the house commitment/i)).not.toBeInTheDocument();
  });
});

describe("App cross-tab history sync", () => {
  beforeEach(() => {
    localStorage.clear();
    mockGetGame.mockReset();
    mockGetHouseCommit.mockResolvedValue(null);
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

describe("App dice picker", () => {
  beforeEach(() => {
    localStorage.clear();
    mockGetGame.mockReset();
    contract.getHouseCommit.mockResolvedValue("commit");
    contract.placeBet.mockReset().mockResolvedValue(1);
    contract.commitHash.mockReset().mockResolvedValue(new Uint8Array(32));
    contract.randomSecret.mockReset().mockReturnValue(new Uint8Array(32));
    freighter.requestAccess.mockReset().mockResolvedValue(ADDRESS);
    freighter.getPublicKey.mockReset().mockResolvedValue(ADDRESS);
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("keeps one tab stop and moves the selection with arrow, Home and End keys", async () => {
    const user = userEvent.setup();
    render(<App />);

    const group = screen.getByRole("radiogroup", {
      name: /pick a number from 1 to 6/i,
    });
    const one = within(group).getByRole("radio", { name: /select number 1/i });
    const two = within(group).getByRole("radio", { name: /select number 2/i });
    const six = within(group).getByRole("radio", { name: /select number 6/i });

    expect(one).toHaveAttribute("tabindex", "0");
    expect(two).toHaveAttribute("tabindex", "-1");
    expect(one).toHaveAttribute("aria-checked", "false");

    one.focus();
    await user.keyboard("{ArrowRight}");

    expect(two).toHaveAttribute("aria-checked", "true");
    expect(two).toHaveAttribute("tabindex", "0");
    expect(two).toHaveFocus();
    expect(one).toHaveAttribute("tabindex", "-1");

    await user.keyboard("{End}");
    expect(six).toHaveAttribute("aria-checked", "true");
    expect(six).toHaveFocus();

    await user.keyboard("{Home}");
    expect(one).toHaveAttribute("aria-checked", "true");
    expect(one).toHaveFocus();
  });

  it("enables Roll after a keyboard selection", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /connect freighter/i }));
    const group = screen.getByRole("radiogroup");
    within(group)
      .getByRole("radio", { name: /select number 1/i })
      .focus();
    await user.keyboard("{ArrowRight}");

    expect(
      await screen.findByRole("button", { name: /roll for 125 xlm/i }),
    ).toBeEnabled();
  });

  it("disables every radio while a roll is in flight", async () => {
    contract.placeBet.mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /connect freighter/i }));
    const group = screen.getByRole("radiogroup");
    within(group)
      .getByRole("radio", { name: /select number 1/i })
      .focus();
    await user.keyboard("{ArrowRight}");

    await user.click(await screen.findByRole("button", { name: /roll for 125 xlm/i }));

    await waitFor(() => {
      within(group)
        .getAllByRole("radio")
        .forEach((radio) => expect(radio).toBeDisabled());
    });
  });
});

describe("App refund window", () => {
  beforeEach(() => {
    localStorage.clear();
    mockGetGame.mockReset();
    contract.getHouseCommit.mockResolvedValue("commit");
    contract.placeBet.mockReset().mockResolvedValue(77);
    contract.commitHash.mockReset().mockResolvedValue(new Uint8Array(32));
    contract.randomSecret.mockReset().mockReturnValue(new Uint8Array(32));
    contract.revealPlayer.mockReset().mockResolvedValue();
    contract.refund.mockReset().mockResolvedValue();
    freighter.requestAccess.mockReset().mockResolvedValue(ADDRESS);
    freighter.getPublicKey.mockReset().mockResolvedValue(ADDRESS);
  });

  afterEach(() => {
    localStorage.clear();
  });

  const openWaitingGame = async (createdAt) => {
    mockGetGame.mockResolvedValue({
      id: 77,
      player: ADDRESS,
      playerGuess: 1,
      roll: 0,
      betAmount: 250_000_000,
      payout: 0,
      status: "WaitingForHouseReveal",
      createdAt,
    });

    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /connect freighter/i }));
    await user.click(screen.getByRole("button", { name: /select number 1/i }));
    await user.click(await screen.findByRole("button", { name: /roll for 125 xlm/i }));
    await screen.findByText(/waiting for house reveal/i);
    return user;
  };

  it("shows the remaining wait instead of a refund button before 24 hours", async () => {
    await openWaitingGame(Math.floor(Date.now() / 1000) - 60 * 60);

    expect(
      screen.queryByRole("button", { name: /claim refund/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/refund available in 23h/i)).toBeInTheDocument();
  });

  it("offers a refund that submits after 24 hours", async () => {
    const user = await openWaitingGame(Math.floor(Date.now() / 1000) - 25 * 60 * 60);

    const button = screen.getByRole("button", { name: /claim refund/i });
    expect(button).toBeEnabled();
    await user.click(button);

    await waitFor(() => {
      expect(contract.refund).toHaveBeenCalledWith({
        address: ADDRESS,
        gameId: 77,
        signTransaction: expect.any(Function),
      });
    });
  });
});
