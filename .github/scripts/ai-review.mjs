/* global process, fetch, console, AbortSignal */
import { readFileSync } from 'node:fs';

const EXCLUDED_PATHS = ['node_modules/', 'dist/', 'build/', 'coverage/', '.git/'];
const EXCLUDED_EXTENSIONS = ['.lock', '.json', '.png', '.jpg', '.svg', '.md'];
const MAX_DIFF_CHARS = 60_000;
const REQUEST_TIMEOUT_MS = 60_000;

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

async function generateReview({ apiKey, model, rules, diff }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const response = await fetch(url, {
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
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`Erro na API do Gemini (${response.status}): ${await response.text()}`);
  }

  const data = await response.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!text) {
    throw new Error('A API do Gemini retornou uma resposta vazia.');
  }

  return text;
}

async function postPrComment({ repo, prNumber, githubToken, body }) {
  const response = await fetch(`https://api.github.com/repos/${repo}/issues/${prNumber}/comments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${githubToken}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'sentinel-ai-code-review',
    },
    body: JSON.stringify({
      body: `## 🤖 Revisão de Código (Gemini Sênior)\n\n${body}`,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`Falha ao postar comentário no PR (${response.status}): ${await response.text()}`);
  }
}

async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  const githubToken = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const prNumber = process.env.PR_NUMBER;
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY não configurada nos secrets do repositório.');
  }
  if (!githubToken || !repo || !prNumber) {
    throw new Error('Variáveis de contexto do GitHub (GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER) ausentes.');
  }

  const rules = readFileSync('.github/review-rules.md', 'utf8');
  const rawDiff = await fetchPrDiff(repo, prNumber, githubToken);
  const filteredDiff = filterDiff(rawDiff);

  if (!filteredDiff.trim()) {
    console.log('Nenhum arquivo elegível para revisão neste PR.');
    return;
  }

  console.log(`Enviando diff (${filteredDiff.length} chars) para o modelo ${model}...`);
  const review = await generateReview({ apiKey, model, rules, diff: filteredDiff });

  await postPrComment({ repo, prNumber, githubToken, body: review });
  console.log('Revisão postada com sucesso no Pull Request!');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
