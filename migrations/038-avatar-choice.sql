ALTER TABLE users ADD COLUMN avatar_choice TEXT NOT NULL DEFAULT 'female'
  CHECK (avatar_choice IN ('female', 'male', 'custom'));

UPDATE users
SET avatar_choice = CASE WHEN avatar_file IS NOT NULL THEN 'custom' ELSE default_avatar END;

ALTER TABLE users DROP COLUMN default_avatar;
