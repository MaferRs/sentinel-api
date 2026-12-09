import type { FastifyBaseLogger } from 'fastify';
import cron from 'node-cron';
import { prisma } from '../lib/prisma.js';
import { checkUrl } from '../services/ping.service.js';

const MONITOR_CRON_SCHEDULE = '* * * * *';

let isRunning = false;

/**
 * Executa um ciclo completo de verificação para todos os monitores ativos
 * e persiste os resultados em lote na tabela PingLog.
 */
export async function runMonitorCycle(logger: FastifyBaseLogger): Promise<void> {
  if (isRunning) {
    logger.warn('Ciclo anterior ainda em execução; pulando disparo atual.');
    return;
  }

  isRunning = true;

  try {
    const activeMonitors = await prisma.monitor.findMany({
      where: { isActive: true },
    });

    if (activeMonitors.length === 0) {
      return;
    }

    const results = await Promise.allSettled(
      activeMonitors.map((monitor) => checkUrl(monitor.url)),
    );

    const pingLogsData = activeMonitors.map((monitor, index) => {
      const settled = results[index];

      if (settled && settled.status === 'fulfilled') {
        const { isUp, statusCode, latencyMs, error } = settled.value;
        return {
          monitorId: monitor.id,
          isUp,
          statusCode,
          latencyMs,
          errorMessage: error,
        };
      }

      const reason =
        settled?.status === 'rejected' && settled.reason instanceof Error
          ? settled.reason.message
          : 'Falha inesperada ao verificar monitor';

      return {
        monitorId: monitor.id,
        isUp: false,
        statusCode: null,
        latencyMs: 0,
        errorMessage: reason,
      };
    });

    await prisma.pingLog.createMany({
      data: pingLogsData,
    });

    logger.info({ totalMonitors: activeMonitors.length }, 'Ciclo de monitoramento concluído');
  } catch (err: unknown) {
    logger.error({ err }, 'Erro ao executar ciclo de monitoramento');
  } finally {
    isRunning = false;
  }
}

/**
 * Inicia o agendamento periódico do worker de monitoramento.
 */
export function startMonitorWorker(logger: FastifyBaseLogger): void {
  cron.schedule(MONITOR_CRON_SCHEDULE, () => {
    void runMonitorCycle(logger);
  });

  logger.info({ schedule: MONITOR_CRON_SCHEDULE }, 'Worker de monitoramento agendado');
}
