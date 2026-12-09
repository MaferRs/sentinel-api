import 'dotenv/config';
import { z } from 'zod';

// Variáveis opcionais vazias no .env (ex: KEY="") chegam como string vazia;
// converter para undefined permite que .optional() e .url() do Zod funcionem corretamente.
const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'homologation', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3333),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória'),
  DISCORD_WEBHOOK_URL: z.preprocess(
    emptyToUndefined,
    z.string().url('DISCORD_WEBHOOK_URL inválida').optional(),
  ),
  GEMINI_API_KEY: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
});

// Fail-fast: valida todas as variáveis no startup para falhar imediatamente se algo estiver errado,
// evitando que a aplicação suba e quebre só durante uma requisição em produção.
export const env = envSchema.parse(process.env);
