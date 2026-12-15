-- The mail to an account's owner when fifty wrong passwords in a quarter of an hour hold its sign-ins: one a day.
-- AlterEnum
ALTER TYPE "AccountMailKind" ADD VALUE 'sign_in_held';
