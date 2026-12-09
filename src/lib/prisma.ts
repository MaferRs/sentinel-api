import { PrismaClient } from '@prisma/client';

// Exporta uma instância única (Singleton) para reaproveitar o pool de conexões com o banco
// em toda a aplicação, evitando esgotar o limite de conexões do PostgreSQL.
export const prisma = new PrismaClient({
  // Mostra as queries SQL no terminal durante o desenvolvimento (ótimo para aprender!)
  log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
});
