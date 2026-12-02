const express = require("express");
const cors = require("cors");
const { createRateLimiter } = require("./rateLimit");
const { createRequestLogger } = require("./requestLogger");

function createApp({ contract, rateLimit, log } = {}) {
  const service = contract || new (require("./services/contract"))();
  const app = express();

  // Read-only public API, so a fixed origin list beats a wildcard.
  const allowedOrigins = (
    process.env.CORS_ORIGIN ||
    "https://stellar-soroban.github.io,http://localhost:5173"
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(createRequestLogger(log));
  app.use(cors({ origin: allowedOrigins }));
  app.use("/api", createRateLimiter(rateLimit));
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  app.get("/api/house", async (_req, res, next) => {
    try {
      const [house, commit, multiplier] = await Promise.all([
        service.getHouse().catch(() => null),
        service.getHouseCommit().catch(() => null),
        service.getPayoutMultiplier().catch(() => 5),
      ]);
      res.json({
        house,
        houseCommit: commit,
        acceptingBets: Boolean(commit),
        payoutMultiplier: multiplier,
        minBetStroops: 1_000_000,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/game/:id", async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Game id must be a positive integer" });
    }
    try {
      const game = await service.getGame(id);
      if (!game) return res.status(404).json({ error: "Game not found" });
      return res.json(game);
    } catch (error) {
      return next(error);
    }
  });

  app.get("/api/stats", async (_req, res, next) => {
    try {
      res.json(await service.getStats());
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/history", async (req, res, next) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 25);
    try {
      res.json({ games: await service.getRecentGames(limit) });
    } catch (error) {
      next(error);
    }
  });

  app.use((_req, res) => {
    res.status(404).json({ error: "Endpoint not found" });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, _next) => {
    console.error(
      JSON.stringify({
        level: "error",
        requestId: req.id,
        method: req.method,
        path: req.path,
        status: 502,
        message: error.message,
      }),
    );
    res.status(502).json({ error: "The contract could not be read" });
  });

  return app;
}

module.exports = { createApp };
