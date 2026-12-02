const { createApp } = require("../app");
const request = require("supertest");

const settledGame = {
  id: 7,
  player: "GPLAYER",
  betAmount: 10_000_000,
  playerGuess: 3,
  playerCommit: "aa",
  houseCommit: "bb",
  status: "Settled",
  roll: 3,
  payout: 50_000_000,
  createdAt: 1_700_000_000,
};

const fakeContract = (overrides = {}) => ({
  getHouse: jest.fn().mockResolvedValue("GHOUSE"),
  getHouseCommit: jest.fn().mockResolvedValue("abcd"),
  getPayoutMultiplier: jest.fn().mockResolvedValue(5),
  getGame: jest.fn().mockResolvedValue(settledGame),
  getRecentGames: jest.fn().mockResolvedValue([settledGame]),
  getStats: jest.fn().mockResolvedValue({
    totalGames: 7,
    sampledGames: 1,
    settledInSample: 1,
    volumeStroops: 10_000_000,
    paidOutStroops: 50_000_000,
    houseCommit: "abcd",
  }),
  ...overrides,
});

describe("TrueRoll API", () => {
  it("reports health", async () => {
    const res = await request(createApp({ contract: fakeContract() })).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("reports the house commit and multiplier", async () => {
    const res = await request(createApp({ contract: fakeContract() })).get("/api/house");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      house: "GHOUSE",
      houseCommit: "abcd",
      acceptingBets: true,
      payoutMultiplier: 5,
    });
  });

  it("pauses betting when the house has not committed", async () => {
    const contract = fakeContract({ getHouseCommit: jest.fn().mockResolvedValue(null) });
    const res = await request(createApp({ contract })).get("/api/house");
    expect(res.status).toBe(200);
    expect(res.body.acceptingBets).toBe(false);
  });

  it("returns a game by id", async () => {
    const contract = fakeContract();
    const res = await request(createApp({ contract })).get("/api/game/7");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(settledGame);
    expect(contract.getGame).toHaveBeenCalledWith(7);
  });

  it("rejects a non-numeric game id", async () => {
    const res = await request(createApp({ contract: fakeContract() })).get("/api/game/abc");
    expect(res.status).toBe(400);
  });

  it("returns 404 for a game the contract does not have", async () => {
    const contract = fakeContract({ getGame: jest.fn().mockResolvedValue(null) });
    const res = await request(createApp({ contract })).get("/api/game/99");
    expect(res.status).toBe(404);
  });

  it("maps contract read failures to 502", async () => {
    const contract = fakeContract({
      getGame: jest.fn().mockRejectedValue(new Error("rpc down")),
    });
    const res = await request(createApp({ contract })).get("/api/game/7");
    expect(res.status).toBe(502);
  });

  it("caps the history limit", async () => {
    const contract = fakeContract();
    const res = await request(createApp({ contract })).get("/api/history?limit=500");
    expect(res.status).toBe(200);
    expect(contract.getRecentGames).toHaveBeenCalledWith(25);
    expect(res.body.games).toHaveLength(1);
  });

  it("answers unknown routes with JSON 404", async () => {
    const res = await request(createApp({ contract: fakeContract() })).get("/nope");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Endpoint not found");
  });

  it("rate limits the public API with a JSON error and Retry-After", async () => {
    const app = createApp({
      contract: fakeContract(),
      rateLimit: { max: 2, windowMs: 60_000 },
    });

    expect((await request(app).get("/api/house")).status).toBe(200);
    expect((await request(app).get("/api/house")).status).toBe(200);
    const res = await request(app).get("/api/house");

    expect(res.status).toBe(429);
    expect(res.body.error).toBeTruthy();
    expect(res.headers["retry-after"]).toBeDefined();
  });

  it("echoes an X-Request-Id and logs one structured line per request", async () => {
    const log = jest.fn();
    const res = await request(createApp({ contract: fakeContract(), log })).get("/health");
    // The logger writes on the response's finish event, just after the body.
    await new Promise((resolve) => setImmediate(resolve));

    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
      requestId: res.headers["x-request-id"],
      method: "GET",
      path: "/health",
      status: 200,
    });
  });
});
