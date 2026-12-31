ALTER TABLE auctionhub_registrations
  DROP FOREIGN KEY fk_ahreg_user,
  ADD CONSTRAINT fk_ahreg_auctionhub_user
    FOREIGN KEY (user_id) REFERENCES auctionhub_users (id)
    ON DELETE CASCADE;
