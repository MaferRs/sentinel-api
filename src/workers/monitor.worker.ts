import type { FastifyBaseLogger } from 'fastify';
import cron from 'node-cron';
import { prisma } from '../lib/prisma.js';
import { processPingResult } from '../services/incident.service.js';
import { checkUrl } from '../services/ping.service.js';
import type { PingResult } from '../types/ping.types.js';

const MONITOR_CRON_SCHEDULE = '* * * * *';

// Trava em memória para evitar sobreposição de ciclos caso uma execução demore mais que o cron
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

    // Promise.allSettled executa os pings em paralelo sem deixar que a falha de um aborte os demais
    const results = await Promise.allSettled(
      activeMonitors.map((monitor) => checkUrl(monitor.url)),
    );

    const pingResults: PingResult[] = activeMonitors.map((_monitor, index) => {
      const settled = results[index];

      if (settled && settled.status === 'fulfilled') {
        return settled.value;
      }

      const reason =
        settled?.status === 'rejected' && settled.reason instanceof Error
          ? settled.reason.message
          : 'Falha inesperada ao verificar monitor';

      return {
        isUp: false,
        statusCode: null,
        latencyMs: 0,
        error: reason,
      };
    });

    const pingLogsData = activeMonitors.map((monitor, index) => {
      const result = pingResults[index]!;
      return {
        monitorId: monitor.id,
        isUp: result.isUp,
        statusCode: result.statusCode,
        latencyMs: result.latencyMs,
        errorMessage: result.error,
      };
    });

    // createMany faz inserção em lote (1 query única), muito mais eficiente que N inserts individuais
    await prisma.pingLog.createMany({
      data: pingLogsData,
    });

    const incidentOutcomes = await Promise.allSettled(
      activeMonitors.map((monitor, index) =>
        processPingResult(monitor, pingResults[index]!, logger),
      ),
    );

    for (const outcome of incidentOutcomes) {
      if (outcome.status === 'rejected') {
        logger.error({ err: outcome.reason }, 'Erro ao processar estado de incidente do monitor');
      }
    }

    logger.info({ totalMonitors: activeMonitors.length }, 'Ciclo de monitoramento concluído');
  } catch (err: unknown) {
    logger.error({ err }, 'Erro ao executar ciclo de monitoramento');
  } finally {
    // Libera a trava mesmo se houver erro inesperado, evitando travar futuros ciclos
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
