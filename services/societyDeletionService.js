const { QueryTypes } = require("sequelize");
const sequelize = require("../config/db");

const qi = (value) => `\`${String(value).replace(/`/g, "``")}\``;
const norm = (value) => String(value).toLowerCase();

async function metadata(transaction) {
  const [tables, columns, fks] = await Promise.all([
    sequelize.query("SELECT TABLE_NAME AS table_name FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE='BASE TABLE'", { type: QueryTypes.SELECT, transaction }),
    sequelize.query("SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE()", { type: QueryTypes.SELECT, transaction }),
    sequelize.query("SELECT TABLE_NAME AS child_table, COLUMN_NAME AS child_column, REFERENCED_TABLE_NAME AS parent_table, REFERENCED_COLUMN_NAME AS parent_column FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL", { type: QueryTypes.SELECT, transaction }),
  ]);
  const cols = new Map();
  for (const row of columns) { const key = norm(row.table_name); if (!cols.has(key)) cols.set(key, new Set()); cols.get(key).add(norm(row.column_name)); }
  return { tables: tables.map((x) => x.table_name), cols, fks };
}

async function idsFor(table, pk, column, ids, transaction) {
  if (!ids?.length) return [];
  const [rows] = await sequelize.query(`SELECT ${qi(pk)} AS id FROM ${qi(table)} WHERE ${qi(column)} IN (:ids)`, { replacements: { ids }, transaction });
  return rows.map((x) => x.id);
}

async function buildScope(societyId, meta, transaction) {
  const idMap = new Map([["societies", [societyId]]]);
  for (const table of meta.tables) {
    const columns = meta.cols.get(norm(table));
    const societyColumn = columns?.has("society_id") ? "society_id" : columns?.has("societyid") ? "societyId" : null;
    if (!societyColumn || norm(table) === "societies") continue;
    const ids = await idsFor(table, "id", societyColumn, [societyId], transaction);
    if (ids.length) idMap.set(norm(table), ids);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const fk of meta.fks) {
      const parentKey = norm(fk.parent_table);
      const parentIds = idMap.get(parentKey);
      if (!parentIds?.length) continue;
      const pk = "id";
      const childIds = await idsFor(fk.child_table, pk, fk.child_column, parentIds, transaction);
      if (!childIds.length) continue;
      const key = norm(fk.child_table);
      const current = idMap.get(key) || [];
      const merged = [...new Set([...current, ...childIds])];
      if (merged.length !== current.length) { idMap.set(key, merged); changed = true; }
    }
  }
  return idMap;
}

async function directCount(table, column, societyId, transaction) {
  const [row] = await sequelize.query(`SELECT COUNT(*) AS count FROM ${qi(table)} WHERE ${qi(column)} = :societyId`, { replacements: { societyId }, transaction });
  return Number(row[0]?.count || 0);
}

async function reassignPreservedUserDefaults(userIds, societyId, transaction) {
  if (!userIds.length) return { updated: 0, preserved: 0 };
  const [users] = await sequelize.query(
    "SELECT id, role FROM users WHERE id IN (:userIds) AND society_id = :societyId",
    { replacements: { userIds, societyId }, transaction }
  );
  let updated = 0;
  for (const user of users) {
    const [memberships] = await sequelize.query(
      `SELECT us.id, us.society_id, us.is_default
       FROM user_societies us
       INNER JOIN societies s ON s.id = us.society_id
       WHERE us.user_id = :userId
         AND us.society_id <> :societyId
         AND us.membership_status = 'ACTIVE'
       ORDER BY us.is_default DESC, us.created_at ASC, us.id ASC`,
      { replacements: { userId: user.id, societyId }, transaction }
    );
    if (!memberships.length) {
      if (user.role === "SUPER_ADMIN") {
        await sequelize.query("UPDATE users SET society_id = NULL WHERE id = :userId AND society_id = :societyId", { replacements: { userId: user.id, societyId }, transaction });
      }
      continue;
    }
    const replacement = memberships[0];
    await sequelize.query(
      "UPDATE users SET society_id = :replacementSocietyId WHERE id = :userId AND society_id = :societyId",
      { replacements: { replacementSocietyId: replacement.society_id, userId: user.id, societyId }, transaction }
    );
    await sequelize.query(
      "UPDATE user_societies SET is_default = CASE WHEN id = :replacementMembershipId THEN 1 ELSE 0 END WHERE user_id = :userId AND membership_status = 'ACTIVE'",
      { replacements: { replacementMembershipId: replacement.id, userId: user.id }, transaction }
    );
    updated += 1;
  }
  return { updated, preserved: users.length };
}

async function previewSocietyDeletion(societyId) {
  return sequelize.transaction(async (transaction) => {
    const [society] = await sequelize.query("SELECT id, name FROM societies WHERE id = :societyId", { replacements: { societyId }, type: QueryTypes.SELECT, transaction });
    if (!society) { const error = new Error("Society is not found."); error.status = 404; throw error; }
    const meta = await metadata(transaction);
    const counts = {};
    for (const table of meta.tables) {
      const columns = meta.cols.get(norm(table));
      const societyColumn = columns?.has("society_id") ? "society_id" : columns?.has("societyid") ? "societyId" : null;
      if (societyColumn) counts[table] = await directCount(table, societyColumn, societyId, transaction);
    }
    const scope = await buildScope(societyId, meta, transaction);
    for (const [table, ids] of scope) if (!(table in counts)) counts[table] = ids.length;
    return { society, counts, files: 0 };
  });
}

async function deleteSocietyCascade(societyId, actorUserId) {
  const result = await sequelize.transaction(async (transaction) => {
    const [society] = await sequelize.query("SELECT id, name, logo_public_id FROM societies WHERE id = :societyId FOR UPDATE", { replacements: { societyId }, type: QueryTypes.SELECT, transaction });
    if (!society) { const error = new Error("Society is not found."); error.status = 404; throw error; }
    const meta = await metadata(transaction);
    const scope = await buildScope(societyId, meta, transaction);
    const userIds = scope.get("users") || [];
    const [shared] = userIds.length ? await sequelize.query("SELECT us.user_id FROM user_societies us INNER JOIN societies s ON s.id = us.society_id WHERE us.user_id IN (:userIds) AND us.society_id <> :societyId AND us.membership_status = 'ACTIVE' GROUP BY us.user_id", { replacements: { userIds, societyId }, transaction }) : [[]];
    const sharedIds = new Set(shared.map((x) => String(x.user_id)));
    const [systemUsers] = userIds.length ? await sequelize.query("SELECT id FROM users WHERE id IN (:userIds) AND role IN ('SUPER_ADMIN')", { replacements: { userIds }, transaction }) : [[]];
    const protectedUserIds = new Set(systemUsers.map((x) => String(x.id)));
    const reassignedDefaults = await reassignPreservedUserDefaults(userIds, societyId, transaction);
    const directTables = new Set();
    for (const table of meta.tables) {
      const columns = meta.cols.get(norm(table));
      if (columns?.has("society_id") || columns?.has("societyid")) directTables.add(norm(table));
    }
    const depth = new Map([["societies", 0]]);
    let depthChanged = true;
    for (let pass = 0; depthChanged && pass < meta.tables.length * 2; pass += 1) {
      depthChanged = false;
      for (const fk of meta.fks) {
        const parentDepth = depth.get(norm(fk.parent_table));
        if (parentDepth === undefined) continue;
        const key = norm(fk.child_table);
        const next = parentDepth + 1;
        if ((depth.get(key) || 0) < next) { depth.set(key, next); depthChanged = true; }
      }
    }
    const order = [...scope.keys()].sort((a, b) => (depth.get(b) || 0) - (depth.get(a) || 0));
    const deleted = {};
    for (const key of order) {
      const table = meta.tables.find((name) => norm(name) === key);
      if (!table || key === "societies") continue;
      let ids = scope.get(key) || [];
      if (key === "users") ids = ids.filter((id) => !sharedIds.has(String(id)) && !protectedUserIds.has(String(id)) && String(id) !== String(actorUserId));
      if (!ids.length) continue;
      const columns = meta.cols.get(key);
      const societyColumn = columns?.has("society_id") ? "society_id" : columns?.has("societyid") ? "societyId" : null;
      const where = key !== "users" && societyColumn && directTables.has(key) ? `${qi(societyColumn)} = :societyId` : `id IN (:ids)`;
      const [result] = await sequelize.query(`DELETE FROM ${qi(table)} WHERE ${where}`, { replacements: { societyId, ids }, transaction });
      deleted[table] = result.affectedRows || 0;
    }
    const remaining = [];
    for (const table of meta.tables) {
      const columns = meta.cols.get(norm(table));
      const societyColumn = columns?.has("society_id") ? "society_id" : columns?.has("societyid") ? "societyId" : null;
      if (!societyColumn || norm(table) === "societies") continue;
      const [rows] = await sequelize.query(`SELECT COUNT(*) AS count FROM ${qi(table)} WHERE ${qi(societyColumn)} = :societyId`, { replacements: { societyId }, transaction });
      if (Number(rows[0]?.count || 0) > 0) remaining.push(`${table}: ${rows[0].count}`);
    }
    if (remaining.length) { const error = new Error(`Society references remain: ${remaining.join(", ")}`); error.status = 409; throw error; }
    const [societyRemaining] = await sequelize.query("SELECT COUNT(*) AS count FROM societies WHERE id = :societyId", { replacements: { societyId }, transaction });
    if (Number(societyRemaining[0].count) !== 1) throw new Error("Society disappeared before final deletion");
    await sequelize.query("DELETE FROM societies WHERE id = :societyId", { replacements: { societyId }, transaction });
    return { society, deleted, sharedUsersPreserved: sharedIds.size, reassignedDefaults, files: { removed: 0, failed: 0 } };
  });
  if (result.society.logo_public_id) {
    try {
      const { destroySocietyLogo } = require("../utils/societyLogo");
      await destroySocietyLogo(result.society.logo_public_id);
      result.files.removed += 1;
    } catch (error) {
      result.files.failed += 1;
      console.warn("[societyDeletion] logo cleanup failed:", error.message);
    }
  }
  return result;
}

module.exports = { previewSocietyDeletion, deleteSocietyCascade };
