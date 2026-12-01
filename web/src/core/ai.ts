import { extractPageCitations, stripPageCitations } from './citations';
import type { AiPersona, AppSettings, ChatMessage } from './types';
import { hasBalancedEnvironments, stripCodeFences } from './validators';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

const PERSONA_PROMPTS: Record<AiPersona, string> = {
  academic: 'Maintain a formal, rigorous, scholarly tone appropriate for peer-reviewed research.',
  concise: 'Be direct, brief, and bullet-oriented. Omit filler.',
  pedagogical: 'Explain concepts step-by-step with clear intuition and helpful examples.',
};

export interface GeminiContentPart {
  text: string;
}

export interface GeminiTurn {
  role: 'user' | 'model';
  parts: GeminiContentPart[];
}

export interface GroundedContextBlock {
  docTitle: string;
  page?: number;
  section?: string | null;
  text: string;
}

export interface StreamCallbacks {
  onToken?: (delta: string, accumulated: string) => void;
  signal?: AbortSignal;
}

export interface LatexGenerationResult {
  code: string;
  isValid: boolean;
  attempts: number;
  warning?: string;
}

function normalizeModelName(model: string): string {
  const clean = (model || '').trim();
  if (!clean) return 'gemini-3.5-flash-lite';
  return clean.replace(/^models\//, '').replace(/^gemini\//, '');
}

/**
 * Validate a Gemini API key (and optionally verify a specific model exists)
 * using the `x-goog-api-key` header (never exposing the key in the URL).
 */
export async function testGeminiApiKey(
  apiKey: string,
  model?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ valid: boolean; error?: string }> {
  const key = (apiKey || '').trim();
  if (!key) {
    return { valid: false, error: 'No API key provided or configured' };
  }

  const endpoint = model?.trim()
    ? `${GEMINI_API_BASE}/models/${encodeURIComponent(normalizeModelName(model))}`
    : `${GEMINI_API_BASE}/models?pageSize=1`;

  try {
    const res = await fetchImpl(endpoint, {
      method: 'GET',
      headers: { 'x-goog-api-key': key },
    });
    if (res.ok) {
      return { valid: true };
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      return { valid: false, error: 'Invalid or unauthorized Gemini API key' };
    }
    if (res.status === 404 && model) {
      return { valid: false, error: `Model "${normalizeModelName(model)}" was not found` };
    }
    return { valid: false, error: `Gemini API returned HTTP ${res.status}` };
  } catch {
    return { valid: false, error: 'Network error while contacting Gemini API' };
  }
}

/**
 * Parse a Gemini SSE stream (`:streamGenerateContent?alt=sse`) and emit text deltas.
 */
export async function consumeGeminiSseStream(
  body: ReadableStream<Uint8Array>,
  onToken?: (delta: string, accumulated: string) => void,
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    try {
      const parsed = JSON.parse(payload) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const parts = parsed.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (typeof part.text === 'string' && part.text.length > 0) {
          accumulated += part.text;
          onToken?.(part.text, accumulated);
        }
      }
    } catch {
      // Ignore partial/malformed SSE keepalive frames
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
      }
    }
    if (buffer.trim()) {
      processLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  return accumulated;
}

async function callGeminiGenerate(params: {
  apiKey: string;
  model: string;
  temperature: number;
  systemInstruction: string;
  contents: GeminiTurn[];
  stream?: boolean;
  callbacks?: StreamCallbacks;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const key = params.apiKey.trim();
  if (!key) {
    throw new Error('Gemini API key is not configured. Add your key in Settings.');
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const model = normalizeModelName(params.model);
  const action = params.stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:${action}`;

  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': key,
    },
    signal: params.callbacks?.signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: params.systemInstruction }] },
      contents: params.contents,
      generationConfig: {
        temperature: params.temperature,
      },
    }),
  });

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new Error('Gemini API key rejected. Check your key in Settings.');
    }
    if (res.status === 429) {
      throw new Error('Gemini API rate limit reached. Please wait a moment and try again.');
    }
    throw new Error(`Gemini API request failed (HTTP ${res.status})`);
  }

  if (params.stream && res.body) {
    return consumeGeminiSseStream(res.body, params.callbacks?.onToken);
  }

  const json = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const text = (json.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? '')
    .join('');
  if (text && params.callbacks?.onToken) {
    params.callbacks.onToken(text, text);
  }
  return text;
}

export function buildGroundedSystemPrompt(
  settings: AppSettings,
  contextBlocks: GroundedContextBlock[],
  maxContextChars: number = 30_000,
): string {
  const userName = settings.userName.trim() || 'Researcher';
  const affiliation = settings.userAffiliation.trim();
  const persona = PERSONA_PROMPTS[settings.aiPersona] ?? PERSONA_PROMPTS.academic;

  const identity = affiliation
    ? `You are Rsrch, a scientific research assistant helping ${userName} (${affiliation}).`
    : `You are Rsrch, a scientific research assistant helping ${userName}.`;

  let contextSection = 'No attached document context.';
  if (contextBlocks.length > 0) {
    const formatted: string[] = [];
    let used = 0;
    for (const block of contextBlocks) {
      const header = block.page
        ? `[p. ${block.page} | ${block.docTitle}${block.section ? ` | ${block.section}` : ''}]`
        : `[${block.docTitle}]`;
      const remaining = maxContextChars - used - header.length - 4;
      if (remaining <= 80) break;
      const snippet = block.text.length > remaining ? `${block.text.slice(0, remaining)}…` : block.text;
      const entry = `${header}:\n${snippet}`;
      formatted.push(entry);
      used += entry.length + 2;
    }
    contextSection = formatted.join('\n\n');
  }

  return [
    identity,
    persona,
    'Answer strictly grounded in the provided document context whenever context is present.',
    'Cite specific PDF pages inline as [p. N] (e.g., [p. 3] or [pp. 4-5]). Do not fabricate citations.',
    '',
    '=== DOCUMENT CONTEXT ===',
    contextSection,
  ].join('\n');
}

export async function streamGroundedAnswer(params: {
  settings: AppSettings;
  question: string;
  history: ChatMessage[];
  contextBlocks: GroundedContextBlock[];
  callbacks?: StreamCallbacks;
  fetchImpl?: typeof fetch;
}): Promise<{ content: string; citedPages: number[] }> {
  const systemInstruction = buildGroundedSystemPrompt(params.settings, params.contextBlocks);
  const turns: GeminiTurn[] = params.history.slice(-20).map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  turns.push({ role: 'user', parts: [{ text: params.question }] });

  const content = await callGeminiGenerate({
    apiKey: params.settings.geminiApiKey,
    model: params.settings.geminiModel,
    temperature: params.settings.aiTemperature,
    systemInstruction,
    contents: turns,
    stream: true,
    callbacks: params.callbacks,
    fetchImpl: params.fetchImpl,
  });

  return {
    content: content.trim(),
    citedPages: extractPageCitations(content),
  };
}

/**
 * Generate or fix LaTeX code with balanced-environment validation and up to
 * `maxRetries` automatic self-correction attempts.
 */
export async function generateValidatedLatex(params: {
  settings: AppSettings;
  mode: 'latex' | 'fix';
  instruction: string;
  currentLatex: string;
  compilerError?: string;
  contextBlocks?: GroundedContextBlock[];
  maxRetries?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<LatexGenerationResult> {
  const maxRetries = Math.max(1, params.maxRetries ?? 3);
  const baseSystem = [
    'You are an expert LaTeX co-author.',
    'Return ONLY valid, compilable LaTeX code with no markdown explanation around it.',
    'Every \\begin{...} must have a matching \\end{...} and all curly braces { } must be balanced.',
    PERSONA_PROMPTS[params.settings.aiPersona] ?? PERSONA_PROMPTS.academic,
  ].join(' ');

  const contextText = (params.contextBlocks ?? [])
    .slice(0, 6)
    .map((b) => `[${b.docTitle}${b.page ? ` p.${b.page}` : ''}]: ${b.text.slice(0, 1200)}`)
    .join('\n\n');

  const basePrompt =
    params.mode === 'fix'
      ? [
          `Fix the following LaTeX compilation error: ${params.compilerError || params.instruction}`,
          '',
          'Current LaTeX:',
          params.currentLatex,
        ].join('\n')
      : [
          `Instruction: ${params.instruction}`,
          contextText ? `\nReference Context:\n${contextText}` : '',
          params.currentLatex ? `\nCurrent LaTeX excerpt:\n${params.currentLatex.slice(0, 4000)}` : '',
        ].join('\n');

  let lastCode = '';
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const prompt =
      attempt === 1
        ? basePrompt
        : `${basePrompt}\n\nCRITICAL: Your previous output had unbalanced \\begin/\\end environments or curly braces. Fix the syntax and return strictly balanced LaTeX.`;

    const raw = await callGeminiGenerate({
      apiKey: params.settings.geminiApiKey,
      model: params.settings.geminiModel,
      temperature: Math.min(params.settings.aiTemperature, 0.2),
      systemInstruction: baseSystem,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      stream: false,
      callbacks: { signal: params.signal },
      fetchImpl: params.fetchImpl,
    });

    lastCode = stripPageCitations(stripCodeFences(raw)).trim();
    if (lastCode && hasBalancedEnvironments(lastCode)) {
      return { code: lastCode, isValid: true, attempts: attempt };
    }
  }

  return {
    code: lastCode,
    isValid: false,
    attempts: maxRetries,
    warning: 'Generated LaTeX may have unbalanced environments or braces — please review before compiling.',
  };
}
