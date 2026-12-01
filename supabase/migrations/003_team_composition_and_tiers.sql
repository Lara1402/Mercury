-- Migration 003: Team Composition (4-5 players, >=2 1st-yr, >=1 2nd-yr), 20,000 KP Budget, Player Categories & Base Prices, 250/500 KP Increments

ALTER TABLE participant_profiles
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'RISING_STAR';
ALTER TABLE participant_profiles
  ADD COLUMN IF NOT EXISTS base_price INT NOT NULL DEFAULT 1000;

ALTER TABLE participant_profiles DROP CONSTRAINT IF EXISTS participant_profiles_category_check;
ALTER TABLE participant_profiles
  ADD CONSTRAINT participant_profiles_category_check
  CHECK (category IN ('MARQUEE', 'ELITE', 'CHALLENGER', 'RISING_STAR'));

ALTER TABLE event_settings ALTER COLUMN initial_owner_kp SET DEFAULT 20000;
ALTER TABLE event_settings ALTER COLUMN default_starting_bid SET DEFAULT 1000;
ALTER TABLE event_settings ALTER COLUMN minimum_increment SET DEFAULT 250;
ALTER TABLE event_settings ALTER COLUMN max_participants_per_owner SET DEFAULT 5;

UPDATE event_settings
SET initial_owner_kp = 20000,
    default_starting_bid = 1000,
    minimum_increment = 250,
    max_participants_per_owner = 5,
    updated_at = NOW()
WHERE key = 'singleton'
  AND initial_owner_kp = 25000
  AND max_participants_per_owner = 10;
