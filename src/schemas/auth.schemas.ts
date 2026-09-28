import { z } from 'zod';

const email = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());
const password = z.string().min(8).max(72);

export const signupSchema = z.object({
  body: z.object({ email, password }),
});

export const loginSchema = z.object({
  body: z.object({ email, password }),
});
