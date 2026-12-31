ALTER TABLE auctionhub_refresh_tokens
  DROP FOREIGN KEY fk_ahrt_user,
  ADD CONSTRAINT fk_ahrt_auctionhub_user
    FOREIGN KEY (user_id) REFERENCES auctionhub_users (id)
    ON DELETE CASCADE;
