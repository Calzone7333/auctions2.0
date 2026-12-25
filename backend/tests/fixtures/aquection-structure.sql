-- STRUCTURE ONLY, for the separate LOCAL test database `auctionhub_test` (scripts/testdb.mjs). No production data.
-- Copied verbatim from `SHOW CREATE TABLE` on aquection_db (MySQL 8.0.46, read-only inspection, 25 Dec 2026), with the
-- AUTO_INCREMENT counters removed. Same columns, types, keys, constraint names and relationships as production, so
-- the writer account's column-level grants and the app's SQL are tested against the real shape.
-- Never run this against aquection_db: every table already exists there and belongs to the other application.

CREATE TABLE `auctions` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `area` text,
  `auction_date` datetime(6) DEFAULT NULL,
  `auction_end_date` datetime(6) DEFAULT NULL,
  `bank_contact_details` text,
  `bank_name` text,
  `bid_increment` decimal(38,2) DEFAULT NULL,
  `borrower_name` text,
  `city_name` text,
  `contact_number` text,
  `contact_officer` text,
  `created_at` datetime(6) DEFAULT NULL,
  `created_by_email` varchar(255) DEFAULT NULL,
  `description` text,
  `emd_amount` decimal(38,2) DEFAULT NULL,
  `emd_last_date` datetime(6) DEFAULT NULL,
  `facing` text,
  `inspection_date` datetime(6) DEFAULT NULL,
  `is_active` bit(1) NOT NULL,
  `locality` text,
  `location` text,
  `notice_url` text,
  `ownership` text,
  `possession` text,
  `property_type` text,
  `reserve_price` decimal(38,2) DEFAULT NULL,
  `title` text,
  `updated_at` datetime(6) DEFAULT NULL,
  `image_url` text,
  `property_id` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `UK_7frhlmxvr03uabi4m3e8jbvet` (`property_id`),
  KEY `idx_is_active` (`is_active`),
  KEY `idx_created_at` (`created_at`),
  KEY `idx_reserve_price` (`reserve_price`),
  KEY `idx_auction_date` (`auction_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `auction_images` (
  `auction_id` bigint NOT NULL,
  `image_url` text,
  KEY `FKo1mnw8kvdxcl2wcac1rg69itc` (`auction_id`),
  CONSTRAINT `FKo1mnw8kvdxcl2wcac1rg69itc` FOREIGN KEY (`auction_id`) REFERENCES `auctions` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `auction_notices` (
  `auction_id` bigint NOT NULL,
  `notice_url` text,
  KEY `FK3rhlk25jj7go38d00jg2j8axk` (`auction_id`),
  CONSTRAINT `FK3rhlk25jj7go38d00jg2j8axk` FOREIGN KEY (`auction_id`) REFERENCES `auctions` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `blogs` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `author` varchar(255) DEFAULT NULL,
  `category` varchar(255) DEFAULT NULL,
  `content` text,
  `created_at` datetime(6) DEFAULT NULL,
  `excerpt` text,
  `image_url` varchar(255) DEFAULT NULL,
  `is_featured` bit(1) NOT NULL,
  `read_time` varchar(255) DEFAULT NULL,
  `title` varchar(255) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Present only so the tests can prove the writer account CANNOT reach them.
CREATE TABLE `users` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) DEFAULT NULL,
  `email` varchar(255) NOT NULL,
  `email_verification_token` varchar(255) DEFAULT NULL,
  `is_email_verified` bit(1) DEFAULT NULL,
  `full_name` varchar(255) DEFAULT NULL,
  `password_hash` varchar(255) NOT NULL,
  `phone_number` varchar(255) DEFAULT NULL,
  `reset_password_token` varchar(255) DEFAULT NULL,
  `reset_password_token_expiry` datetime(6) DEFAULT NULL,
  `role` enum('USER','ADMIN') DEFAULT NULL,
  `updated_at` datetime(6) DEFAULT NULL,
  `is_verified` bit(1) DEFAULT NULL,
  `account_type` enum('FREE','PREMIUM') DEFAULT NULL,
  `plan_expiry_date` datetime(6) DEFAULT NULL,
  `email_verification_expiry` datetime(6) DEFAULT NULL,
  `failed_login_attempts` int DEFAULT NULL,
  `locked_until` datetime(6) DEFAULT NULL,
  `blocked` bit(1) NOT NULL,
  `copy_count` int NOT NULL,
  `alert_city` varchar(255) DEFAULT NULL,
  `failed_attempt` int DEFAULT NULL,
  `lock_time` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `UK_6dotkott2kjsp8vw4d0m25fb7` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `payments` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `amount` bigint DEFAULT NULL,
  `created_at` datetime(6) DEFAULT NULL,
  `currency` varchar(255) DEFAULT NULL,
  `customer_email` varchar(255) DEFAULT NULL,
  `customer_name` varchar(255) DEFAULT NULL,
  `customer_phone` varchar(255) DEFAULT NULL,
  `description` varchar(255) DEFAULT NULL,
  `order_id` varchar(255) DEFAULT NULL,
  `payment_id` varchar(255) DEFAULT NULL,
  `status` varchar(255) DEFAULT NULL,
  `user_id` bigint DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `FKj94hgy9v5fw1munb90tar2eje` (`user_id`),
  CONSTRAINT `FKj94hgy9v5fw1munb90tar2eje` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `user_saved_auctions` (
  `user_id` bigint NOT NULL,
  `auction_id` bigint DEFAULT NULL,
  KEY `FKftym5c449cglrya83r8yvn06b` (`user_id`),
  CONSTRAINT `FKftym5c449cglrya83r8yvn06b` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
