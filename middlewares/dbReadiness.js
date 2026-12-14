const { dbManager, isDbConnectionError } = require("../services/dbManager");

function requireDbReady(req, res, next) {
  if (dbManager.isReady()) {
    return next();
  }
  return res.status(503).json({
    success: false,
    message: "Service temporarily unavailable. Please try again shortly.",
  });
}

function dbErrorHandler(err, req, res, next) {
  if (isDbConnectionError(err)) {
    dbManager.markDegraded(err);
    if (res.headersSent) return next(err);
    return res.status(503).json({
      success: false,
      message: "Service temporarily unavailable. Please try again shortly.",
    });
  }
  return next(err);
}

module.exports = {
  requireDbReady,
  dbErrorHandler,
};
