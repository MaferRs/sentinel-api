import type { Monitor } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import { env } from '../config/env.js';
import type { PingResult } from '../types/ping.types.js';

const DISCORD_TIMEOUT_MS = 5000;
const COLOR_INCIDENT_OPEN = 0xef4444;
const COLOR_INCIDENT_RESOLVED = 0x22c55e;

interface DiscordEmbed {
  title: string;
  description: string;
  color: number;
  fields: Array<{ name: string; value: string; inline?: boolean }>;
  timestamp: string;
}

// Prioriza o webhook configurado no monitor e usa o global do .env como fallback
function resolveWebhookUrl(monitor: Monitor): string | undefined {
  return monitor.discordWebhook?.trim() || env.DISCORD_WEBHOOK_URL;
}

// Captura falhas internamente para que uma indisponibilidade do Discord não interrompa o monitoramento
async function postDiscordEmbed(
  webhookUrl: string,
  embed: DiscordEmbed,
  monitorId: string,
  logger: FastifyBaseLogger,
): Promise<void> {
  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embeds: [embed] }),
      signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS),
    });

    if (!response.ok) {
      logger.error(
        { monitorId, statusCode: response.status },
        'Discord retornou erro ao enviar alerta de incidente',
      );
      return;
    }

    logger.info({ monitorId }, 'Alerta enviado ao Discord com sucesso');
  } catch (err: unknown) {
    logger.error({ monitorId, err }, 'Falha ao enviar alerta para o webhook do Discord');
  }
}

/**
 * Envia um alerta no Discord informando a abertura de um incidente.
 */
export async function sendIncidentOpenedAlert(
  monitor: Monitor,
  pingResult: PingResult,
  aiDiagnosis: string,
  logger: FastifyBaseLogger,
): Promise<void> {
  const webhookUrl = resolveWebhookUrl(monitor);
  if (!webhookUrl) {
    logger.warn(
      { monitorId: monitor.id },
      'Nenhum webhook do Discord configurado; alerta ignorado',
    );
    return;
  }

  const embed: DiscordEmbed = {
    title: `🔴 Serviço fora do ar: ${monitor.name}`,
    description: `O monitor detectou falhas consecutivas ao verificar **${monitor.url}**.`,
    color: COLOR_INCIDENT_OPEN,
    fields: [
      {
        name: 'Status HTTP',
        value: pingResult.statusCode ? String(pingResult.statusCode) : 'Sem resposta',
        inline: true,
      },
      {
        name: 'Latência',
        value: `${pingResult.latencyMs}ms`,
        inline: true,
      },
      {
        name: 'Detalhes do Erro',
        value: pingResult.error ?? 'Erro desconhecido',
      },
      { name: 'Diagnóstico automático', value: aiDiagnosis },
    ],
    timestamp: new Date().toISOString(),
  };

  await postDiscordEmbed(webhookUrl, embed, monitor.id, logger);
}

/**
 * Envia um alerta no Discord informando a resolução de um incidente.
 */
export async function sendIncidentResolvedAlert(
  monitor: Monitor,
  pingResult: PingResult,
  logger: FastifyBaseLogger,
): Promise<void> {
  const webhookUrl = resolveWebhookUrl(monitor);
  if (!webhookUrl) {
    logger.warn(
      { monitorId: monitor.id },
      'Nenhum webhook do Discord configurado; alerta ignorado',
    );
    return;
  }

  const embed: DiscordEmbed = {
    title: `🟢 Serviço restabelecido: ${monitor.name}`,
    description: `O endpoint **${monitor.url}** voltou a responder normalmente.`,
    color: COLOR_INCIDENT_RESOLVED,
    fields: [
      {
        name: 'Status HTTP',
        value: pingResult.statusCode ? String(pingResult.statusCode) : '200',
        inline: true,
      },
      {
        name: 'Latência Atual',
        value: `${pingResult.latencyMs}ms`,
        inline: true,
      },
    ],
    timestamp: new Date().toISOString(),
  };

  await postDiscordEmbed(webhookUrl, embed, monitor.id, logger);
}
