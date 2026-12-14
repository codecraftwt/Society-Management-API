const EventEmitter = require("events");
const sequelize = require("../config/db");

const STATES = {
  INITIALIZING: "INITIALIZING",
  READY: "READY",
  DEGRADED: "DEGRADED",
  SHUTTING_DOWN: "SHUTTING_DOWN",
};

const TRANSIENT_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "PROTOCOL_CONNECTION_LOST",
  "ER_CON_COUNT_ERROR",
]);

const TRANSIENT_NAMES = new Set([
  "SequelizeConnectionError",
  "SequelizeConnectionRefusedError",
  "SequelizeHostNotFoundError",
  "SequelizeHostNotReachableError",
  "SequelizeInvalidConnectionError",
  "SequelizeConnectionTimedOutError",
  "SequelizeConnectionAcquireTimeoutError",
]);

function isDbConnectionError(err) {
  if (!err) return false;
  if (TRANSIENT_NAMES.has(err.name)) return true;
  const code = err.code || err.original?.code || err.parent?.code;
  if (code && TRANSIENT_CODES.has(code)) return true;
  const msg = String(err.message || "");
  return /ECONNREFUSED|ECONNRESET|PROTOCOL_CONNECTION_LOST|ETIMEDOUT/i.test(msg);
}

class DbManager extends EventEmitter {
  constructor() {
    super();
    this.state = STATES.INITIALIZING;
    this.lastHealthyAt = null;
    this.lastError = null;
    this.consecutiveFailures = 0;
    this.degradedSince = null;
    this.recoveryDurationMs = null;
    this.hasBeenReadyOnce = false;
    this._reconnectTimer = null;
    this._reconnecting = false;
  }

  getState() {
    return this.state;
  }

  isReady() {
    return this.state === STATES.READY;
  }

  isShuttingDown() {
    return this.state === STATES.SHUTTING_DOWN;
  }

  getStatusSnapshot() {
    return {
      state: this.state,
      lastHealthyAt: this.lastHealthyAt,
      lastError: this.lastError ? String(this.lastError.message || this.lastError) : null,
      consecutiveFailures: this.consecutiveFailures,
      recoveryDurationMs: this.recoveryDurationMs,
    };
  }

  async verifyConnection() {
    await sequelize.authenticate();
    await sequelize.query("SELECT 1");
  }

  _markReady() {
    const prev = this.state;
    const now = Date.now();
    if (this.degradedSince) {
      this.recoveryDurationMs = now - this.degradedSince;
      this.degradedSince = null;
    }
    this.state = STATES.READY;
    this.lastHealthyAt = new Date(now).toISOString();
    this.lastError = null;
    this.consecutiveFailures = 0;

    if (!this.hasBeenReadyOnce) {
      this.hasBeenReadyOnce = true;
      this.emit("firstReady");
    }
    if (prev !== STATES.READY) {
      console.log(`[dbManager] Database state -> READY${this.recoveryDurationMs ? ` (recovered in ${this.recoveryDurationMs}ms)` : ""}`);
      this.emit("ready");
    }
  }

  markDegraded(err) {
    if (this.state === STATES.SHUTTING_DOWN) return;
    const prev = this.state;
    this.state = STATES.DEGRADED;
    this.lastError = err || new Error("Database connection lost");
    this.consecutiveFailures += 1;
    if (!this.degradedSince) {
      this.degradedSince = Date.now();
    }
    if (prev !== STATES.DEGRADED) {
      console.error(`[dbManager] Database state -> DEGRADED (${this.lastError.message})`);
      this.emit("degraded", this.lastError);
    }
    this._scheduleReconnect();
  }

  _computeBackoffMs() {
    const base = Math.min(1000 * Math.pow(2, Math.max(0, this.consecutiveFailures - 1)), 30000);
    const jitter = base * 0.2 * (Math.random() * 2 - 1); // ±20% jitter
    return Math.max(500, Math.round(base + jitter));
  }

  _scheduleReconnect() {
    if (this.state === STATES.SHUTTING_DOWN || this._reconnecting || this._reconnectTimer) return;
    const delayMs = this._computeBackoffMs();
    console.log(`[dbManager] Scheduling reconnect attempt in ${delayMs}ms (failures: ${this.consecutiveFailures})`);
    this._reconnectTimer = setTimeout(async () => {
      this._reconnectTimer = null;
      await this._attemptReconnect();
    }, delayMs);
  }

  async _attemptReconnect() {
    if (this.state === STATES.SHUTTING_DOWN || this._reconnecting) return;
    this._reconnecting = true;
    try {
      await this.verifyConnection();
      this._markReady();
    } catch (err) {
      this.lastError = err;
      this.consecutiveFailures += 1;
      if (!this.degradedSince) this.degradedSince = Date.now();
      this.state = STATES.DEGRADED;
      console.error(`[dbManager] Reconnect failed: ${err.message}`);
    } finally {
      this._reconnecting = false;
      if (this.state === STATES.DEGRADED) {
        this._scheduleReconnect();
      }
    }
  }

  async init() {
    if (this.state === STATES.SHUTTING_DOWN) return;
    try {
      await this.verifyConnection();
      this._markReady();
    } catch (err) {
      this.markDegraded(err);
    }
  }

  async shutdown() {
    this.state = STATES.SHUTTING_DOWN;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    try {
      await sequelize.close();
      console.log("[dbManager] Sequelize connections closed.");
    } catch (err) {
      console.error("[dbManager] Error closing Sequelize:", err.message);
    }
  }
}

const dbManager = new DbManager();

module.exports = {
  dbManager,
  STATES,
  isDbConnectionError,
};
