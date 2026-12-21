import { z } from 'zod';

const email = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());
const password = z.string().min(8).refine((value) => Buffer.byteLength(value) <= 72, {
  message: 'Password must fit within 72 UTF-8 bytes',
});

export const signupSchema = z.object({
  body: z.object({ email, password }),
});

export const loginSchema = z.object({
  body: z.object({ email, password: z.string().min(1).max(1024) }),
});
