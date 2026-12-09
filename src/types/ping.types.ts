/**
 * Resultado padronizado de uma verificação HTTP (ping) em uma URL.
 */
export interface PingResult {
  isUp: boolean;
  /** Fica null quando ocorre erro de rede/DNS/timeout antes de receber resposta HTTP. */
  statusCode: number | null;
  latencyMs: number;
  error: string | null;
}
