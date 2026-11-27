-- Assign every user account a unique customer ID number (e.g. HB-100001).
ALTER TABLE users ADD COLUMN IF NOT EXISTS customer_code TEXT;

WITH ordered_users AS (
  SELECT id, row_number() OVER (ORDER BY id) AS rn
  FROM users
  WHERE customer_code IS NULL OR trim(customer_code) = ''
)
UPDATE users u
   SET customer_code = 'HB-' || (100000 + o.rn)::text
  FROM ordered_users o
 WHERE u.id = o.id;

ALTER TABLE users ALTER COLUMN customer_code SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_customer_code_uq ON users (customer_code);
