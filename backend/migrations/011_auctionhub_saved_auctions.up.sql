CREATE TABLE IF NOT EXISTS auctionhub_saved_auctions (
  user_id BIGINT NOT NULL,
  auction_id BIGINT NOT NULL,
  PRIMARY KEY (user_id, auction_id),
  KEY idx_ahu_saved_auction (auction_id),
  CONSTRAINT fk_ahu_saved_user
    FOREIGN KEY (user_id) REFERENCES auctionhub_users(id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
