/* global process, fetch, console, AbortSignal, setTimeout */
import { readFileSync } from 'node:fs';

const EXCLUDED_PATHS = ['node_modules/', 'dist/', 'build/', 'coverage/', '.git/'];
const EXCLUDED_EXTENSIONS = ['.lock', '.json', '.png', '.jpg', '.svg', '.md'];
const MAX_DIFF_CHARS = 60_000;
const MAX_COMMENT_CHARS = 65_000;
const REQUEST_TIMEOUT_MS = 60_000;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const MAX_RETRY_ATTEMPTS = 3;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldReviewFile(filePath) {
  if (EXCLUDED_PATHS.some((prefix) => filePath.startsWith(prefix))) {
    return false;
  }
  if (EXCLUDED_EXTENSIONS.some((ext) => filePath.endsWith(ext))) {
    return false;
  }
  return true;
}

function filterDiff(rawDiff) {
  // Divide o diff completo em chunks por arquivo, mantendo o cabeçalho "diff --git " no início de cada bloco
  const chunks = rawDiff.split(/(?=^diff --git )/m);
  const kept = chunks.filter((chunk) => {
    const match = chunk.match(/^diff --git a\/(.+?) b\//);
    if (!match) return false;
    return shouldReviewFile(match[1]);
  });

  const combined = kept.join('\n');
  if (combined.length <= MAX_DIFF_CHARS) {
    return combined;
  }
  return `${combined.slice(0, MAX_DIFF_CHARS)}\n\n... [diff truncado por limite de tamanho]`;
}

async function fetchPrDiff(repo, prNumber, githubToken) {
  const response = await fetch(`https://api.github.com/repos/${repo}/pulls/${prNumber}`, {
    headers: {
      Authorization: `Bearer ${githubToken}`,
      Accept: 'application/vnd.github.v3.diff',
      'User-Agent': 'sentinel-ai-code-review',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`Falha ao buscar diff do PR (${response.status}): ${await response.text()}`);
  }

  return response.text();
}

function extractGeminiText(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.candidates)) {
    return null;
  }

  const text = data.candidates[0]?.content?.parts?.[0]?.text;
  if (typeof text !== 'string' || !text.trim()) {
    return null;
  }

  return text;
}

function extractGithubModelsText(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.choices)) {
    return null;
  }

  const text = data.choices[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) {
    return null;
  }

  return text;
}

function isRetryableNetworkError(err) {
  return (
    err instanceof Error &&
    (err.name === 'TimeoutError' || err.name === 'AbortError' || err instanceof TypeError)
  );
}

async function fetchWithRetry(url, options, providerName) {
  for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt += 1) {
    let response;
    try {
      response = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      if (isRetryableNetworkError(err) && attempt < MAX_RETRY_ATTEMPTS) {
        const waitMs = attempt * 3000;
        console.warn(
          `Falha de rede/timeout em ${providerName} (${err.name}) na tentativa ${attempt}/${MAX_RETRY_ATTEMPTS}. Aguardando ${waitMs / 1000}s...`,
        );
        await sleep(waitMs);
        continue;
      }
      throw err;
    }

    if (response.ok) {
      return response;
    }

    const errorBody = await response.text();
    if (RETRYABLE_STATUSES.has(response.status) && attempt < MAX_RETRY_ATTEMPTS) {
      const waitMs = attempt * 3000;
      console.warn(
        `${providerName} retornou ${response.status} (tentativa ${attempt}/${MAX_RETRY_ATTEMPTS}). Aguardando ${waitMs / 1000}s...`,
      );
      await sleep(waitMs);
      continue;
    }

    throw new Error(`Erro em ${providerName} (${response.status}): ${errorBody}`);
  }
}

async function generateWithGemini({ apiKey, model, rules, diff }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const response = await fetchWithRetry(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: rules }],
        },
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Analise o diff do Pull Request abaixo seguindo estritamente suas diretrizes de revisão.\n\n\`\`\`diff\n${diff}\n\`\`\``,
              },
            ],
          },
        ],
      }),
    },
    'Gemini',
  );

  const data = await response.json();
  const text = extractGeminiText(data);
  if (!text) {
    throw new Error('A API do Gemini retornou uma resposta inválida ou vazia.');
  }

  return text;
}

async function generateWithGithubModels({ githubToken, model, rules, diff }) {
  const response = await fetchWithRetry(
    'https://models.github.ai/inference/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${githubToken}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: rules },
          {
            role: 'user',
            content: `Analise o diff do Pull Request abaixo seguindo estritamente suas diretrizes de revisão.\n\n\`\`\`diff\n${diff}\n\`\`\``,
          },
        ],
      }),
    },
    'GitHub Models',
  );

  const data = await response.json();
  const text = extractGithubModelsText(data);

  if (!text) {
    throw new Error('O GitHub Models retornou uma resposta inválida ou vazia.');
  }

  return text;
}

async function generateReviewWithFallback({
  apiKey,
  githubToken,
  geminiModel,
  fallbackModel,
  rules,
  diff,
}) {
  if (apiKey) {
    try {
      console.log(`Enviando diff (${diff.length} chars) para Gemini (${geminiModel})...`);
      const text = await generateWithGemini({ apiKey, model: geminiModel, rules, diff });
      return { text, provider: `Gemini (${geminiModel})` };
    } catch (err) {
      console.warn(
        `Falha no Gemini, acionando fallback para GitHub Models (${fallbackModel}):`,
        err.message,
      );
    }
  } else {
    console.warn(`GEMINI_API_KEY ausente; usando GitHub Models (${fallbackModel}) diretamente.`);
  }

  const text = await generateWithGithubModels({ githubToken, model: fallbackModel, rules, diff });
  return { text, provider: `GitHub Models (${fallbackModel})` };
}

async function postPrComment({ repo, prNumber, githubToken, provider, body }) {
  const header = `## 🤖 Revisão de Código (${provider})\n\n`;
  const maxBodyLength = MAX_COMMENT_CHARS - header.length;
  const truncationNotice = '\n\n... [revisão truncada por limite de tamanho da API do GitHub]';
  const safeBody =
    body.length <= maxBodyLength
      ? body
      : `${body.slice(0, maxBodyLength - truncationNotice.length)}${truncationNotice}`;

  const response = await fetch(`https://api.github.com/repos/${repo}/issues/${prNumber}/comments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${githubToken}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'sentinel-ai-code-review',
    },
    body: JSON.stringify({
      body: `${header}${safeBody}`,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(
      `Falha ao postar comentário no PR (${response.status}): ${await response.text()}`,
    );
  }
}

async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  const githubToken = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const prNumber = process.env.PR_NUMBER;
  const geminiModel = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const fallbackModel = process.env.GITHUB_FALLBACK_MODEL || 'openai/gpt-4o-mini';

  if (!githubToken || !repo || !prNumber) {
    throw new Error(
      'Variáveis de contexto do GitHub (GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER) ausentes.',
    );
  }

  const rules = readFileSync('.github/review-rules.md', 'utf8');
  const rawDiff = await fetchPrDiff(repo, prNumber, githubToken);
  const filteredDiff = filterDiff(rawDiff);

  if (!filteredDiff.trim()) {
    console.log('Nenhum arquivo elegível para revisão neste PR.');
    return;
  }

  const { text, provider } = await generateReviewWithFallback({
    apiKey,
    githubToken,
    geminiModel,
    fallbackModel,
    rules,
    diff: filteredDiff,
  });

  await postPrComment({ repo, prNumber, githubToken, provider, body: text });
  console.log(`Revisão postada com sucesso no Pull Request usando ${provider}!`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
