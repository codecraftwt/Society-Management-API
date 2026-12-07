const { TenancyRentConfiguration } = require("../models");

const createRentConfig = (transaction, data) => TenancyRentConfiguration.create(data, { transaction });
const closeActiveRent = (transaction, flatId, tenantId, effectiveTo) =>
  TenancyRentConfiguration.update({ is_active: false, effective_to: effectiveTo }, {
    where: { flat_id: flatId, tenant_user_id: tenantId, is_active: true }, transaction,
  });
module.exports = { createRentConfig, closeActiveRent };
