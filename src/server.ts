import fastify from 'fastify';
import cors from '@fastify/cors';
import 'dotenv/config';
import { monitorsRoutes } from './routes/monitors.js';
import { startMonitorWorker } from './workers/monitor.worker.js';

export const app = fastify({
  logger: true,
});

await app.register(cors, {
  origin: true,
});

// Registro das Rotas
await app.register(monitorsRoutes);

// Rota Raiz
app.get('/', async () => {
  return {
    message: 'Sentinel API está online!',
    docs: '/health',
  };
});

// Rota de Health Check
app.get('/health', async () => {
  return { status: 'ok', timestamp: new Date().toISOString() };
});

const port = Number(process.env.PORT) || 3333;

try {
  // host '0.0.0.0' permite receber conexões externas em containers/Docker, não apenas localhost
  await app.listen({ port, host: '0.0.0.0' });
  app.log.info(`🚀 Sentinel API rodando em http://localhost:${port}`);
  // Inicia o worker somente após o servidor subir com sucesso e compartilha o logger estruturado (pino)
  startMonitorWorker(app.log);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
