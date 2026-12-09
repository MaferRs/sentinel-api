import type { Monitor } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import { prisma } from '../lib/prisma.js';
import type { PingResult } from '../types/ping.types.js';
import { sendIncidentOpenedAlert, sendIncidentResolvedAlert } from './discord.service.js';

// Exige 2 falhas seguidas para abrir incidente, evitando falsos positivos por oscilação momentânea
const FAILURE_THRESHOLD = 2;

/**
 * Atualiza o contador de falhas do monitor e gerencia a abertura ou
 * resolução de incidentes conforme o resultado do ping.
 */
export async function processPingResult(
  monitor: Monitor,
  pingResult: PingResult,
  logger: FastifyBaseLogger,
): Promise<void> {
  if (!pingResult.isUp) {
    const nextFailures = monitor.consecutiveFailures + 1;

    // Transação atômica: garante que atualizar o contador e criar o incidente ocorram juntos
    const openedIncident = await prisma.$transaction(async (tx) => {
      await tx.monitor.update({
        where: { id: monitor.id },
        data: { consecutiveFailures: nextFailures },
      });

      if (nextFailures < FAILURE_THRESHOLD) {
        return null;
      }

      // Idempotência: se já existe incidente aberto, não cria duplicado nem envia novo alerta
      const existingOpenIncident = await tx.incident.findFirst({
        where: { monitorId: monitor.id, status: 'OPEN' },
      });

      if (existingOpenIncident) {
        return null;
      }

      return tx.incident.create({
        data: {
          monitorId: monitor.id,
          status: 'OPEN',
        },
      });
    });

    // Alerta é disparado fora da transação para não segurar conexão/lock no banco durante o HTTP
    if (openedIncident) {
      logger.warn(
        { monitorId: monitor.id, incidentId: openedIncident.id },
        'Incidente aberto após falhas consecutivas',
      );
      await sendIncidentOpenedAlert(monitor, pingResult, logger);
    }

    return;
  }

  const resolvedIncident = await prisma.$transaction(async (tx) => {
    if (monitor.consecutiveFailures > 0) {
      await tx.monitor.update({
        where: { id: monitor.id },
        data: { consecutiveFailures: 0 },
      });
    }

    const openIncident = await tx.incident.findFirst({
      where: { monitorId: monitor.id, status: 'OPEN' },
    });

    if (!openIncident) {
      return null;
    }

    return tx.incident.update({
      where: { id: openIncident.id },
      data: {
        status: 'RESOLVED',
        resolvedAt: new Date(),
      },
    });
  });

  if (resolvedIncident) {
    logger.info(
      { monitorId: monitor.id, incidentId: resolvedIncident.id },
      'Incidente resolvido automaticamente',
    );
    await sendIncidentResolvedAlert(monitor, pingResult, logger);
  }
}
