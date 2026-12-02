-- Allow deleting users referenced by wallet_transactions.actor_id
ALTER TABLE wallet_transactions ALTER COLUMN actor_id DROP NOT NULL;
ALTER TABLE wallet_transactions DROP CONSTRAINT IF EXISTS wallet_transactions_actor_id_fkey;
ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_actor_id_fkey
  FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL;
