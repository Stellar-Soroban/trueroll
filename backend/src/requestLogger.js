const { randomUUID } = require("crypto");

// One structured line per request. Only method, path, status and timing are
// logged: headers, query strings and bodies may carry secrets.
function createRequestLogger(log = console.log) {
  return (req, res, next) => {
    const id = randomUUID();
    req.id = id;
    res.setHeader("X-Request-Id", id);
    const started = process.hrtime.bigint();

    res.on("finish", () => {
      log(
        JSON.stringify({
          level: "info",
          requestId: id,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
        }),
      );
    });

    next();
  };
}

module.exports = { createRequestLogger };
