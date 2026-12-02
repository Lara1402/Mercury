-- Allow more than 10 owners (remove BETWEEN 1 AND 10 cap on owner_number)
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_owner_number_check;
ALTER TABLE users ADD CONSTRAINT users_owner_number_check CHECK (owner_number IS NULL OR owner_number >= 1);

ALTER TABLE owner_invites DROP CONSTRAINT IF EXISTS owner_invites_owner_number_check;
ALTER TABLE owner_invites ADD CONSTRAINT owner_invites_owner_number_check CHECK (owner_number IS NULL OR owner_number >= 1);
