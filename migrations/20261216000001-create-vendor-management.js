"use strict";

async function exists(conn, table) {
  const [rows] = await conn.query("SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [table]);
  return rows.length > 0;
}

module.exports = {
  async up(conn, isDryRun) {
    if (isDryRun) return;
    await conn.query("ALTER TABLE society_financial_accounts MODIFY account_type ENUM('SAVINGS','CURRENT','CASH','OTHER','VENDOR_ADVANCE_ASSET') NOT NULL DEFAULT 'SAVINGS'").catch(() => {});
    await conn.query("ALTER TABLE ledger_entries MODIFY source ENUM('BILL','MAINTENANCE','AMENITY','EXPENSE','ADJUSTMENT','CASH_IN','ACCOUNT_TRANSFER','FD_TRANSFER','FD_MATURITY','FD_INTEREST','VENDOR_ADVANCE') NOT NULL").catch(() => {});
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_categories (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, name VARCHAR(120) NOT NULL,
      description TEXT NULL, status ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE', created_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_vendor_category_society_name (society_id,name), KEY idx_vendor_category_status (society_id,status),
      FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendors (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_type ENUM('INDIVIDUAL','COMPANY') NOT NULL,
      name VARCHAR(180) NOT NULL, contact_person VARCHAR(180) NULL, mobile VARCHAR(30) NULL, alternate_mobile VARCHAR(30) NULL,
      email VARCHAR(180) NULL, address TEXT NULL, city VARCHAR(100) NULL, state VARCHAR(100) NULL, pin_code VARCHAR(20) NULL,
      business_type VARCHAR(120) NULL, pan_number VARCHAR(30) NULL, gst_number VARCHAR(40) NULL, description TEXT NULL,
      status ENUM('ACTIVE','INACTIVE','ARCHIVED') NOT NULL DEFAULT 'ACTIVE', created_by INT NULL, updated_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_vendor_society_status (society_id,status), KEY idx_vendor_society_name (society_id,name), FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_category_maps (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_id INT NOT NULL, category_id INT NOT NULL,
      UNIQUE KEY uq_vendor_category_map (society_id,vendor_id,category_id), FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE,
      FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE, FOREIGN KEY (category_id) REFERENCES vendor_categories(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_documents (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_id INT NOT NULL, document_group_id VARCHAR(80) NOT NULL,
      version INT NOT NULL DEFAULT 1, is_current TINYINT(1) NOT NULL DEFAULT 1, document_name VARCHAR(180) NOT NULL, document_type VARCHAR(80) NOT NULL,
      storage_key VARCHAR(500) NOT NULL, expiry_date DATE NULL, status ENUM('ACTIVE','ARCHIVED') NOT NULL DEFAULT 'ACTIVE', uploaded_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_vendor_document_version (vendor_id,document_group_id,version), KEY idx_vendor_documents_current (society_id,vendor_id,is_current),
      FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE, FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_document_histories (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_document_id INT NOT NULL, vendor_id INT NOT NULL, version INT NOT NULL,
      storage_key VARCHAR(500) NOT NULL, change_type VARCHAR(50) NOT NULL, changed_by INT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_vendor_document_history (society_id,vendor_id,created_at), FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE,
      FOREIGN KEY (vendor_document_id) REFERENCES vendor_documents(id) ON DELETE CASCADE, FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_agreements (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_id INT NOT NULL, agreement_group_id VARCHAR(80) NOT NULL, version INT NOT NULL DEFAULT 1,
      is_current TINYINT(1) NOT NULL DEFAULT 1, title VARCHAR(180) NOT NULL, start_date DATE NOT NULL, end_date DATE NOT NULL, amount DECIMAL(14,2) NULL,
      terms TEXT NULL, storage_key VARCHAR(500) NULL, status ENUM('ACTIVE','SUPERSEDED','EXPIRED','TERMINATED') NOT NULL DEFAULT 'ACTIVE', created_by INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_vendor_agreement_version (agreement_group_id,version), KEY idx_vendor_agreement_current (society_id,vendor_id,is_current),
      FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE, FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_agreement_histories (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, agreement_id INT NOT NULL, agreement_group_id VARCHAR(80) NOT NULL, version INT NOT NULL,
      snapshot_json JSON NOT NULL, snapshot_reason VARCHAR(180) NOT NULL, snapshotted_by INT NOT NULL, snapshotted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_vendor_agreement_history (society_id,agreement_id), FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE, FOREIGN KEY (agreement_id) REFERENCES vendor_agreements(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_ratings (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_id INT NOT NULL, committee_member_id INT NOT NULL, rating INT NOT NULL, feedback TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_vendor_rating_author (society_id,vendor_id,committee_member_id), FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE, FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_invoices (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_id INT NOT NULL, agreement_id INT NULL, expense_category_id INT NOT NULL,
      invoice_number VARCHAR(100) NOT NULL, normalized_invoice_number VARCHAR(100) NOT NULL, invoice_date DATE NOT NULL, due_date DATE NULL,
      description TEXT NULL, total_amount DECIMAL(14,2) NOT NULL, paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0, outstanding_amount DECIMAL(14,2) NOT NULL,
      status ENUM('DRAFT','SUBMITTED','APPROVED','REJECTED','PARTIALLY_PAID','PAID','CANCELLED') NOT NULL DEFAULT 'DRAFT', submitted_by INT NULL, approved_by INT NULL,
      rejection_reason TEXT NULL, rejected_by INT NULL, storage_key VARCHAR(500) NULL, submitted_at DATETIME NULL, approved_at DATETIME NULL, rejected_at DATETIME NULL,
      created_by INT NULL, updated_by INT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_vendor_invoice_number (society_id,vendor_id,normalized_invoice_number), KEY idx_vendor_invoice_status (society_id,status,due_date),
      FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE, FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE,
      FOREIGN KEY (expense_category_id) REFERENCES expense_categories(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_invoice_histories (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_invoice_id INT NOT NULL, event_type VARCHAR(60) NOT NULL,
      from_status VARCHAR(30) NULL, to_status VARCHAR(30) NULL, reason TEXT NULL, snapshot_json JSON NULL, actor_id INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, KEY idx_invoice_history (society_id,vendor_invoice_id,created_at),
      FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE, FOREIGN KEY (vendor_invoice_id) REFERENCES vendor_invoices(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_payments (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_id INT NOT NULL, vendor_invoice_id INT NULL, expense_id INT NULL,
      financial_account_id INT NOT NULL, expense_category_id INT NOT NULL, purpose ENUM('ADVANCE','INVOICE_PAYMENT') NOT NULL, amount DECIMAL(14,2) NOT NULL,
      payment_date DATE NOT NULL, payment_mode ENUM('CASH','UPI','BANK_TRANSFER','CHEQUE','OTHER') NOT NULL, reference_no VARCHAR(120) NULL,
      idempotency_key VARCHAR(160) NOT NULL, status ENUM('POSTED','REVERSED') NOT NULL DEFAULT 'POSTED', notes TEXT NULL, recorded_by INT NULL,
      reversed_by INT NULL, reversal_reason TEXT NULL, reversed_at DATETIME NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_vendor_payment_idempotency (society_id,idempotency_key), UNIQUE KEY uq_vendor_payment_expense (expense_id), KEY idx_vendor_payment_list (society_id,vendor_id,purpose,status),
      FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE, FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE,
      FOREIGN KEY (vendor_invoice_id) REFERENCES vendor_invoices(id), FOREIGN KEY (expense_id) REFERENCES expenses(id), FOREIGN KEY (financial_account_id) REFERENCES society_financial_accounts(id), FOREIGN KEY (expense_category_id) REFERENCES expense_categories(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_advance_allocations (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_payment_id INT NOT NULL, vendor_invoice_id INT NOT NULL, allocated_amount DECIMAL(14,2) NOT NULL,
      status ENUM('ALLOCATED','REVERSED') NOT NULL DEFAULT 'ALLOCATED', allocated_by INT NULL, reversed_by INT NULL, reversed_at DATETIME NULL, reversal_reason TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_advance_allocation_payment (society_id,vendor_payment_id), KEY idx_advance_allocation_invoice (society_id,vendor_invoice_id),
      FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE, FOREIGN KEY (vendor_payment_id) REFERENCES vendor_payments(id) ON DELETE CASCADE, FOREIGN KEY (vendor_invoice_id) REFERENCES vendor_invoices(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_payment_reversal_requests (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_payment_id INT NOT NULL, requested_by INT NOT NULL, reviewed_by INT NULL,
      reason TEXT NOT NULL, review_reason TEXT NULL, status ENUM('PENDING','APPROVED','REJECTED','EXECUTED') NOT NULL DEFAULT 'PENDING', requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      reviewed_at DATETIME NULL, executed_at DATETIME NULL, UNIQUE KEY uq_vendor_reversal_status (society_id,vendor_payment_id,status), KEY idx_vendor_reversal_pending (society_id,status),
      FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE, FOREIGN KEY (vendor_payment_id) REFERENCES vendor_payments(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_settlement_documents (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_invoice_id INT NOT NULL, document_number VARCHAR(120) NOT NULL, version INT NOT NULL,
      snapshot_json JSON NOT NULL, storage_key VARCHAR(500) NOT NULL, status ENUM('ACTIVE','INVALIDATED') NOT NULL DEFAULT 'ACTIVE', invalidated_at DATETIME NULL,
      invalidation_reason TEXT NULL, generated_by INT NULL, generated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_settlement_document_number (document_number),
      UNIQUE KEY uq_settlement_version (vendor_invoice_id,version), KEY idx_settlement_status (vendor_invoice_id,status), FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE, FOREIGN KEY (vendor_invoice_id) REFERENCES vendor_invoices(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.query(`CREATE TABLE IF NOT EXISTS vendor_advance_recognitions (
      id INT AUTO_INCREMENT PRIMARY KEY, society_id INT NOT NULL, vendor_payment_id INT NOT NULL, allocation_id INT NOT NULL,
      expense_id INT NOT NULL, amount DECIMAL(14,2) NOT NULL, recognized_by INT NOT NULL, recognized_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_advance_recognition_allocation (allocation_id), UNIQUE KEY uq_advance_recognition_expense (expense_id),
      FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE, FOREIGN KEY (vendor_payment_id) REFERENCES vendor_payments(id) ON DELETE CASCADE,
      FOREIGN KEY (allocation_id) REFERENCES vendor_advance_allocations(id) ON DELETE CASCADE, FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  },
  async down(conn, isDryRun) {
    if (isDryRun) return;
    for (const table of ["vendor_advance_recognitions","vendor_settlement_documents","vendor_payment_reversal_requests","vendor_advance_allocations","vendor_payments","vendor_invoice_histories","vendor_invoices","vendor_ratings","vendor_agreement_histories","vendor_agreements","vendor_document_histories","vendor_documents","vendor_category_maps","vendors","vendor_categories"]) if (await exists(conn, table)) await conn.query(`DROP TABLE ${table}`);
  },
};
