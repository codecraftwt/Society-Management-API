const { Op } = require("sequelize");
const { LedgerEntry, FinancialAuditLog, SocietyFinancialAccount, Society } = require("../models");

const VALID_SOURCES = [
  "BILL",
  "MAINTENANCE",
  "AMENITY",
  "EXPENSE",
  "ADJUSTMENT",
  "CASH_IN",
  "ACCOUNT_TRANSFER",
  "FD_TRANSFER",
  "FD_MATURITY",
  "FD_INTEREST",
  "VENDOR_ADVANCE",
];
const VALID_TYPES = ["CREDIT", "DEBIT"];

/* Roles that carry finance/admin authority. Order = seniority for audit stamps. */
const ROLE_PRIORITY = ["SUPER_ADMIN", "SOCIETY_ADMIN", "ACCOUNTANT", "COMMITTEE_MEMBER", "ADMIN"];
/* Roles that never author finance actions on their own (consumer fallbacks). */
const CONSUMER_ROLES = ["RESIDENT", "TENANT", "GUARD", "FAMILY_MEMBER"];

/**
 * Normalize a role string (COMMITTEE is an alias for COMMITTEE_MEMBER).
 */
function normalizeRole(r) {
  const s = String(r || "").toUpperCase().replace(/\s+/g, "_").trim();
  if (s === "COMMITTEE") return "COMMITTEE_MEMBER";
  return s;
}

/**
 * Resolve the role that should be stamped on a ledger / audit row.
 *
 * The mobile/web clients fall back to a consumer role (e.g. RESIDENT) when no
 * active admin role header is sent, even though the actor holds a finance role.
 * This helper prefers the actor's active finance/admin role and, when the
 * active role is a pure consumer fallback, records the most senior finance role
 * the actor actually holds. This keeps audit attribution correct for actions
 * performed by accountants / committee members / super admins.
 */
function resolveActorRole(actor) {
  if (!actor) return null;
  const active = normalizeRole(actor.activeRole || actor.role);
  const roles = (Array.isArray(actor.roles) ? actor.roles : []).map(normalizeRole);

  if (ROLE_PRIORITY.includes(active)) return active;

  if (!active || CONSUMER_ROLES.includes(active)) {
    const held = roles.filter((r) => ROLE_PRIORITY.includes(r));
    if (held.length) return ROLE_PRIORITY.find((r) => held.includes(r)) || held[0];
  }

  return active || roles[0] || null;
}

/**
 * Ensure the society has an active CASH account; creates one lazily if missing.
 */
async function ensureCashAccount(societyId, transaction) {
  if (!societyId) return null;
  const opts = transaction ? { transaction } : {};
  let cash = await SocietyFinancialAccount.findOne({
    where: { society_id: societyId, account_type: "CASH" },
    ...opts,
  });
  if (!cash) {
    cash = await SocietyFinancialAccount.create(
      {
        society_id: societyId,
        account_name: "Cash in Hand",
        account_type: "CASH",
        opening_balance: 0,
        current_balance: 0,
        is_default: false,
        status: "ACTIVE",
      },
      opts
    );
  }
  return cash;
}

/**
 * Resolve the society's active default bank account (non-CASH).
 */
async function getDefaultBankAccount(societyId, transaction) {
  if (!societyId) return null;
  const opts = transaction ? { transaction } : {};
  const explicitDefault = await SocietyFinancialAccount.findOne({
    where: {
      society_id: societyId,
      is_default: true,
      status: "ACTIVE",
      account_type: { [Op.ne]: "CASH" },
    },
    ...opts,
  });
  if (explicitDefault) return explicitDefault;

  return SocietyFinancialAccount.findOne({
    where: {
      society_id: societyId,
      status: "ACTIVE",
      account_type: { [Op.ne]: "CASH" },
    },
    order: [["id", "ASC"]],
    ...opts,
  });
}

/**
 * Atomically apply a signed balance delta to a SocietyFinancialAccount.
 */
async function applyAccountBalanceDelta({ financialAccountId, delta, transaction }) {
  if (!financialAccountId || !Number.isFinite(Number(delta)) || Number(delta) === 0) return null;
  const acc = await SocietyFinancialAccount.findByPk(financialAccountId, {
    ...(transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {}),
  });
  if (!acc) return null;
  const nextBal = Math.round((Number(acc.current_balance || 0) + Number(delta)) * 100) / 100;
  await acc.update({ current_balance: nextBal }, transaction ? { transaction } : {});
  return acc;
}

/**
 * Create a ledger entry inside the given transaction.
 * The unique DB key (society_id, source, reference_id, type) prevents
 * duplicate entries for the same financial unit when referenceId is non-null.
 */
async function createLedgerEntry({
  societyId,
  type,
  source,
  referenceId = null,
  amount,
  entryDate,
  description = null,
  financialAccountId = null,
  fdTransactionId = null,
  actor,
  transaction,
  skipBalanceUpdate = false,
}) {
  if (!societyId) throw new Error("society_id is required for a ledger entry");
  if (!VALID_TYPES.includes(type)) throw new Error(`Invalid ledger type: ${type}`);
  if (!VALID_SOURCES.includes(source)) throw new Error(`Invalid ledger source: ${source}`);
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt < 0) throw new Error("Ledger amount must be a non-negative number");

  if (referenceId !== null && referenceId !== undefined) {
    const existing = await LedgerEntry.findOne({
      where: { society_id: societyId, type, source, reference_id: referenceId },
      ...(transaction ? { transaction } : {}),
    });
    if (existing) return existing; // idempotent - never double post
  }

  const entry = await LedgerEntry.create(
    {
      society_id: societyId,
      financial_account_id: financialAccountId || null,
      fd_transaction_id: fdTransactionId || null,
      type,
      source,
      reference_id: referenceId,
      amount: amt,
      entry_date: entryDate || new Date().toISOString().slice(0, 10),
      description,
      created_by: actor?.id ?? null,
      created_by_role: resolveActorRole(actor),
    },
    transaction ? { transaction } : {}
  );

  if (financialAccountId && !skipBalanceUpdate && amt > 0) {
    const delta = type === "CREDIT" ? amt : -amt;
    await applyAccountBalanceDelta({ financialAccountId, delta, transaction });
  }

  return entry;
}

/**
 * Reverse a previously posted ledger entry (void/cancel).
 * Marks the original REVERSED and posts the opposite-type entry.
 */
async function reverseLedgerEntry({ entry, actor, reason, transaction, skipBalanceUpdate = false }) {
  if (!entry || (entry.status && entry.status === "REVERSED")) return entry;

  const reversalType = entry.type === "CREDIT" ? "DEBIT" : "CREDIT";
  const amt = Number(entry.amount);

  const reversal = await LedgerEntry.create(
    {
      society_id: entry.society_id,
      financial_account_id: entry.financial_account_id || null,
      fd_transaction_id: entry.fd_transaction_id || null,
      type: reversalType,
      source: entry.source,
      reference_id: entry.reference_id,
      amount: amt,
      entry_date: new Date().toISOString().slice(0, 10),
      description: `Reversal: ${reason || "voided"}`,
      created_by: actor?.id ?? null,
      created_by_role: resolveActorRole(actor),
      status: "POSTED",
      reversal_of_id: entry.id,
    },
    transaction ? { transaction } : {}
  );

  await entry.update({ status: "REVERSED" }, transaction ? { transaction } : {});

  if (entry.financial_account_id && !skipBalanceUpdate && amt > 0) {
    const delta = reversalType === "CREDIT" ? amt : -amt;
    await applyAccountBalanceDelta({
      financialAccountId: entry.financial_account_id,
      delta,
      transaction,
    });
  }

  return reversal;
}

/**
 * Write an audit log row (outside or inside a transaction).
 */
async function auditLog({
  societyId,
  action,
  entityType = null,
  entityId = null,
  oldValue = null,
  newValue = null,
  reason = null,
  actor,
  transaction,
}) {
  let resolvedReason = reason && typeof reason === "string" ? reason.trim() : null;

  if (!resolvedReason) {
    const oldV = oldValue || {};
    const newV = newValue || {};
    const rawAmt = newV.amount ?? oldV.amount ?? newV.opening_balance ?? oldV.opening_balance;
    const formattedAmt =
      rawAmt !== undefined && rawAmt !== null && !isNaN(Number(rawAmt))
        ? `₹${Number(rawAmt).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        : "";
    const payee = newV.pay_to || oldV.pay_to || "";

    const purpose = (newV.reason || oldV.reason || "").toString().trim();

    if (action === "EXPENSE_CREATE") {
      resolvedReason = purpose
        ? `Paid ${formattedAmt || "amount"} to ${payee || "vendor"} for ${purpose}`
        : `Paid ${formattedAmt || "amount"} to ${payee || "vendor"}`;
    } else if (action === "EXPENSE_VOID") {
      resolvedReason = purpose
        ? `Cancelled payment of ${formattedAmt || "amount"} to ${payee || "vendor"} (${purpose})`
        : `Cancelled payment of ${formattedAmt || "amount"} to ${payee || "vendor"}`;
    } else if (action === "EXPENSE_UPDATE") {
      const oldRawAmt = oldV.amount;
      const oldAmt = oldRawAmt !== undefined && oldRawAmt !== null && !isNaN(Number(oldRawAmt))
        ? `₹${Number(oldRawAmt).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        : "";
      if (oldAmt && formattedAmt && oldAmt !== formattedAmt) {
        resolvedReason = `Updated payment for ${payee || "vendor"}: ${oldAmt} to ${formattedAmt}${purpose ? ` (${purpose})` : ""}`;
      } else {
        resolvedReason = purpose
          ? `Updated payment for ${payee || "vendor"} (${purpose} - ${formattedAmt || "amount"})`
          : `Updated payment details for ${payee || "vendor"}`;
      }
    } else if (action === "OPENING_BALANCE_SET") {
      resolvedReason = `Opening balance set to ${formattedAmt || "amount"}`;
    } else if (action === "OPENING_BALANCE_ADJUST") {
      resolvedReason = `Opening balance changed to ${formattedAmt || "amount"}`;
    } else if (action === "PAYMENT_REVERSED") {
      resolvedReason = `Payment of ${formattedAmt || "amount"} reversed`;
    } else if (action === "MANUAL_ADJUSTMENT") {
      resolvedReason = "Manual balance adjustment";
    }
  }

  return FinancialAuditLog.create(
    {
      society_id: societyId,
      action,
      entity_type: entityType,
      entity_id: entityId,
      old_value: oldValue,
      new_value: newValue,
      reason: resolvedReason,
      performed_by: actor?.id ?? null,
      performed_by_role: resolveActorRole(actor),
      performed_at: new Date(),
    },
    transaction ? { transaction } : {}
  );
}

module.exports = {
  createLedgerEntry,
  reverseLedgerEntry,
  auditLog,
  resolveActorRole,
  ensureCashAccount,
  getDefaultBankAccount,
  applyAccountBalanceDelta,
  VALID_SOURCES,
  VALID_TYPES,
};
