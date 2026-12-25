# Admin audit log: design

**Status:** design only. The table is **not** created (owner decision 4, 25 Dec 2026). Today the same entries go to the server log through `src/admin/admin.audit.js`.

## What is recorded

One entry per committed Add or Edit. Nothing is recorded for reads, and there are no deletes to record.

| Field | Example | Notes |
|---|---|---|
| `at` | `2026-12-25 16:40:00.123000` | Indian time, the same format as the other app's DATETIME(6) columns |
| `adminId` | `3` | `auctionhub_admins.id` from the server session. Never from the browser. |
| `role` | `ADMIN` | The role at the time of the change |
| `action` | `auction.update` | One of: `auction.create`, `auction.update`, `auction.images.add`, `auction.images.update`, `auction.notices.add`, `auction.notices.update`, `blog.create`, `blog.update` |
| `table` | `auctions` | The table that changed |
| `key` | `12001` | The row id. Media rows have no id, so it's the auction id. |
| `fields` | `["title","reservePrice"]` | Field names that actually changed |

**Values are not logged.** Keeping before/after values (a "diff") would make the log a second copy of business data. That is optional below, and needs its own approval.

## Proposed table (NOT executed)

```sql
-- FOR REVIEW ONLY. Not run. New table; no existing table is altered. Prefix avoids the other app's Flyway names.
CREATE TABLE `auctionhub_admin_audit` (
  `id`         bigint       NOT NULL AUTO_INCREMENT,
  `at`         datetime(6)  NOT NULL,
  `admin_id`   bigint       NOT NULL,
  `role`       enum('VIEWER','ADMIN','SUPER_ADMIN') NOT NULL,
  `action`     varchar(40)  NOT NULL,
  `table_name` varchar(64)  NOT NULL,
  `row_key`    varchar(64)  NOT NULL,
  `fields`     json         NOT NULL,
  `request_id` varchar(64)  DEFAULT NULL,
  -- optional, only if approved: `changes` json DEFAULT NULL  (before/after of changed columns; never passwords or tokens)
  PRIMARY KEY (`id`),
  KEY `idx_audit_admin_at` (`admin_id`, `at`),
  KEY `idx_audit_row` (`table_name`, `row_key`),
  CONSTRAINT `fk_audit_admin` FOREIGN KEY (`admin_id`) REFERENCES `auctionhub_admins` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Writer may only append and read; no UPDATE, no DELETE: the log can't be rewritten by the app.
GRANT SELECT, INSERT ON `aquection_db`.`auctionhub_admin_audit` TO 'auctionhub_writer'@'localhost';
```

This depends on migration 002 (`auctionhub_admins`) for the foreign key.

## When the table is approved

1. Add an `insertAudit(conn, entry)` repository method.
2. Call it **inside** the same transaction as the change, so a change without an audit row can't commit.
3. Add the `GRANT` above to `docs/sql/auctionhub_writer.grants.sql`, and `auctionhub_admin_audit` to `WRITABLE_TABLES` in `src/admin/writerDb.js`. The grant checker refuses any table that isn't on that list.
4. Add a read-only "Activity" page:
   - SUPER_ADMIN sees all entries;
   - ADMIN sees their own (`admin-management-plan.md` §4).

**Retention:** to be decided. Proposed: keep 2 years, archive by an owner-run job; the app never deletes.
