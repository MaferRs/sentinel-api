# Sentinel API

O Sentinel é uma API de monitoramento de disponibilidade para aplicações e serviços web. Você cadastra os endpoints que deseja acompanhar e a aplicação os verifica automaticamente, registra o histórico e envia alertas ao Discord quando detecta uma indisponibilidade.

## Por que o projeto existe

Uma aplicação pode parar de responder depois de uma falha, mudança de configuração ou problema de infraestrutura. Sem monitoramento, a equipe pode só descobrir quando alguém tenta usar o serviço. O Sentinel acompanha endpoints continuamente e mantém registros que ajudam a perceber e investigar esses problemas.

## O que está implementado

- API REST para criar, listar, consultar, atualizar, pausar e remover monitores.
- Validação de URLs HTTP/HTTPS com bloqueio de endereços locais e privados.
- Verificação periódica dos monitores ativos, com timeout e medição de latência.
- Persistência dos resultados de cada verificação no PostgreSQL.
- Abertura de incidente após falhas consecutivas e resolução quando o serviço volta.
- Alertas de incidente aberto e resolvido via webhook do Discord.
- Diagnóstico técnico com Gemini quando um incidente abre, salvo no incidente e incluído no alerta do Discord.
- Endpoint de saúde para verificar se a API está respondendo.

O projeto ainda está em desenvolvimento. Autenticação, métricas agregadas e uma interface/status page estão previstos no roadmap, mas ainda não fazem parte do fluxo implementado. Se a chave do Gemini não estiver configurada ou a chamada falhar, o incidente e o alerta seguem com a mensagem "Diagnóstico automático indisponível no momento".

## Tecnologias

- Node.js e TypeScript
- Fastify para a API HTTP
- PostgreSQL e Prisma para persistência
- `node-cron` para agendar o monitoramento
- `@google/genai` para gerar diagnósticos dos incidentes
- Zod para validação
- Webhooks do Discord para notificações

## Requisitos

- Node.js compatível com as dependências do projeto
- npm
- Docker e Docker Compose, para executar o PostgreSQL localmente

## Como executar localmente

1. Instale as dependências:

   ```bash
   npm install
   ```

2. Copie `.env.example` para `.env` e configure `DATABASE_URL`. O exemplo pressupõe o PostgreSQL local iniciado pelo Docker Compose:

   ```bash
   docker compose up -d
   ```

   Configure também `PORT` se quiser usar uma porta diferente (o padrão é `3333`). Para receber notificações, informe um webhook em `DISCORD_WEBHOOK_URL` ou configure um webhook individual no monitor. Não compartilhe nem versione o arquivo `.env`.

Para habilitar diagnósticos automáticos, configure `GEMINI_API_KEY` no `.env`. Sem essa chave, os incidentes continuam sendo abertos e alertados com a mensagem padrão de indisponibilidade do diagnóstico.

3. Gere o Prisma Client e sincronize o schema com o banco local:

   ```bash
   npx prisma generate
   npx prisma db push
   ```

4. Inicie a API em modo de desenvolvimento:

   ```bash
   npm run dev
   ```

A API ficará disponível em `http://localhost:3333`. Ao iniciar, também agenda o worker que verifica monitores ativos uma vez por minuto.

## Endpoints

| Método | Caminho | Descrição |
| --- | --- | --- |
| `GET` | `/` | Mensagem de boas-vindas e referência ao health check |
| `GET` | `/health` | Estado e horário da API |
| `POST` | `/monitors` | Cadastra um monitor |
| `GET` | `/monitors` | Lista monitores e contagens de logs/incidentes |
| `GET` | `/monitors/:id` | Consulta um monitor com registros recentes |
| `PATCH` | `/monitors/:id` | Atualiza dados, ativa ou pausa um monitor |
| `DELETE` | `/monitors/:id` | Remove um monitor |

Exemplo de cadastro:

```json
{
  "name": "Site da empresa",
  "url": "https://example.com",
  "discordWebhook": null
}
```

`discordWebhook` é opcional; quando omitido, a aplicação pode usar o webhook global configurado por variável de ambiente. As URLs cadastradas precisam apontar para serviços externos usando HTTP ou HTTPS.

## Scripts

| Comando | Ação |
| --- | --- |
| `npm run dev` | Executa a API com recarga durante o desenvolvimento |
| `npm run build` | Compila o TypeScript para `dist/` |
| `npm start` | Executa a versão compilada |
| `npm run typecheck` | Verifica os tipos TypeScript |
| `npm run lint` | Analisa o código com ESLint |
| `npm run format:check` | Verifica a formatação com Prettier |

## Estrutura principal

```text
prisma/       Schema e migrações do banco
src/config/   Validação das variáveis de ambiente
src/lib/      Cliente Prisma
src/routes/   Rotas HTTP dos monitores
src/services/ Verificações, incidentes e alertas
src/utils/    Validação de URLs externas
src/workers/  Agendamento das verificações
```

## Próximos passos

O roadmap do projeto descreve etapas futuras, incluindo diagnóstico técnico com IA, autenticação, métricas históricas e uma interface com status page. Consulte `docs/ROADMAP.md` para acompanhar o planejamento.
