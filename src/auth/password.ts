import bcrypt from "bcryptjs";

const ROUNDS = 12;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/**
 * A valid bcrypt hash of a random string, compared against when a user
 * doesn't exist so login timing doesn't reveal which emails are registered.
 */
export const DUMMY_HASH = "$2b$12$5MwLTAcwg.5EPme4zz6/fek74BF3afyG/DySASlg53xnyTIdA9arq";
