-- The mail to an account's owner when five wrong current passwords in a row in its settings make the next try wait:
-- one a day.
-- AlterEnum
ALTER TYPE "AccountMailKind" ADD VALUE 'password_checks_held';
