-- Switch user login/registration identifier from email to phone number.
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;
UPDATE users
   SET phone = CASE
     WHEN phone IS NOT NULL AND trim(phone) <> '' THEN phone
     WHEN email IS NOT NULL AND trim(email) <> '' THEN email
     ELSE 'user_' || id::text
   END
 WHERE phone IS NULL OR trim(phone) = '';
ALTER TABLE users ALTER COLUMN phone SET NOT NULL;
DROP INDEX IF EXISTS users_email_uq;
CREATE UNIQUE INDEX IF NOT EXISTS users_phone_uq ON users (phone);
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
