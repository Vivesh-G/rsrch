import { extractPageCitations, stripPageCitations } from './citations';
import type { AiPersona, AppSettings, ChatMessage } from './types';
import { hasBalancedEnvironments, stripCodeFences } from './validators';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

const PERSONA_PROMPTS: Record<AiPersona, string> = {
  academic: 'Maintain a formal, rigorous, scholarly tone appropriate for peer-reviewed research.',
  concise: 'Be direct, brief, and bullet-oriented. Omit filler.',
  pedagogical: 'Explain concepts step-by-step with clear intuition and helpful examples.',
};

export interface GeminiTurn { role: 'user' | 'model'; parts: Array<{ text: string }>; }
export interface GroundedContextBlock { docTitle: string; page?: number; section?: string | null; text: string; }
export interface StreamCallbacks { onToken?: (delta: string, accumulated: string) => void; signal?: AbortSignal; }
export interface LatexGenerationResult { code: string; isValid: boolean; attempts: number; warning?: string; }

const normalizeModel = (m: string) =>
  (m || '').trim().replace(/^(?:models|gemini)\//, '') || 'gemini-3.5-flash-lite';

export async function testGeminiApiKey(
  apiKey: string, model?: string, fetchImpl: typeof fetch = fetch,
): Promise<{ valid: boolean; error?: string }> {
  const key = (apiKey || '').trim();
  if (!key) return { valid: false, error: 'No API key provided or configured' };
  const endpoint = model?.trim()
    ? `${GEMINI_API_BASE}/models/${encodeURIComponent(normalizeModel(model))}`
    : `${GEMINI_API_BASE}/models?pageSize=1`;
  try {
    const res = await fetchImpl(endpoint, { method: 'GET', headers: { 'x-goog-api-key': key } });
    if (res.ok) return { valid: true };
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      return { valid: false, error: 'Invalid or unauthorized Gemini API key' };
    }
    if (res.status === 404 && model) {
      return { valid: false, error: `Model "${normalizeModel(model)}" was not found` };
    }
    return { valid: false, error: `Gemini API returned HTTP ${res.status}` };
  } catch {
    return { valid: false, error: 'Network error while contacting Gemini API' };
  }
}

export async function consumeGeminiSseStream(
  body: ReadableStream<Uint8Array>,
  onToken?: (delta: string, accumulated: string) => void,
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', accumulated = '';

  const processLine = (raw: string) => {
    const line = raw.trim();
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    try {
      const parsed = JSON.parse(payload) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      for (const part of parsed.candidates?.[0]?.content?.parts ?? []) {
        if (part.text) { accumulated += part.text; onToken?.(part.text, accumulated); }
      }
    } catch { /* ignore keepalive/partial frames */ }
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      lines.forEach(processLine);
    }
    if (buffer.trim()) processLine(buffer);
  } finally {
    reader.releaseLock();
  }
  return accumulated;
}

async function callGeminiGenerate(params: {
  apiKey: string; model: string; temperature: number; systemInstruction: string;
  contents: GeminiTurn[]; stream?: boolean; callbacks?: StreamCallbacks; fetchImpl?: typeof fetch;
}): Promise<string> {
  const key = params.apiKey.trim();
  if (!key) throw new Error('Gemini API key is not configured. Add your key in Settings.');
  const action = params.stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  const res = await (params.fetchImpl ?? fetch)(
    `${GEMINI_API_BASE}/models/${encodeURIComponent(normalizeModel(params.model))}:${action}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      signal: params.callbacks?.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: params.systemInstruction }] },
        contents: params.contents,
        generationConfig: { temperature: params.temperature },
      }),
    },
  );
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error('Gemini API key rejected. Check your key in Settings.');
    if (res.status === 429) throw new Error('Gemini API rate limit reached. Please wait a moment and try again.');
    throw new Error(`Gemini API request failed (HTTP ${res.status})`);
  }
  if (params.stream && res.body) return consumeGeminiSseStream(res.body, params.callbacks?.onToken);

  const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  if (text) params.callbacks?.onToken?.(text, text);
  return text;
}

export function buildGroundedSystemPrompt(
  settings: AppSettings, contextBlocks: GroundedContextBlock[], maxContextChars = 30_000,
): string {
  const userName = settings.userName.trim() || 'Researcher';
  const aff = settings.userAffiliation.trim();
  const formatted: string[] = [];
  let used = 0;
  for (const b of contextBlocks) {
    const header = b.page ? `[p. ${b.page} | ${b.docTitle}${b.section ? ` | ${b.section}` : ''}]` : `[${b.docTitle}]`;
    const rem = maxContextChars - used - header.length - 4;
    if (rem <= 80) break;
    const entry = `${header}:\n${b.text.length > rem ? `${b.text.slice(0, rem)}…` : b.text}`;
    formatted.push(entry);
    used += entry.length + 2;
  }

  return [
    `You are Rsrch, a scientific research assistant helping ${userName}${aff ? ` (${aff})` : ''}.`,
    PERSONA_PROMPTS[settings.aiPersona] ?? PERSONA_PROMPTS.academic,
    'Answer strictly grounded in the provided document context whenever context is present.',
    'Cite specific PDF pages inline as [p. N] (e.g., [p. 3] or [pp. 4-5]). Do not fabricate citations.',
    '', '=== DOCUMENT CONTEXT ===',
    formatted.length ? formatted.join('\n\n') : 'No attached document context.',
  ].join('\n');
}

export async function streamGroundedAnswer(params: {
  settings: AppSettings; question: string; history: ChatMessage[];
  contextBlocks: GroundedContextBlock[]; callbacks?: StreamCallbacks; fetchImpl?: typeof fetch;
}): Promise<{ content: string; citedPages: number[] }> {
  const turns: GeminiTurn[] = [
    ...params.history.slice(-20).map((m) => ({
      role: (m.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
      parts: [{ text: m.content }],
    })),
    { role: 'user', parts: [{ text: params.question }] },
  ];
  const content = await callGeminiGenerate({
    apiKey: params.settings.geminiApiKey, model: params.settings.geminiModel,
    temperature: params.settings.aiTemperature,
    systemInstruction: buildGroundedSystemPrompt(params.settings, params.contextBlocks),
    contents: turns, stream: true, callbacks: params.callbacks, fetchImpl: params.fetchImpl,
  });
  return { content: content.trim(), citedPages: extractPageCitations(content) };
}

export async function generateValidatedLatex(params: {
  settings: AppSettings; mode: 'latex' | 'fix'; instruction: string; currentLatex: string;
  compilerError?: string; contextBlocks?: GroundedContextBlock[]; maxRetries?: number;
  signal?: AbortSignal; fetchImpl?: typeof fetch;
}): Promise<LatexGenerationResult> {
  const maxRetries = Math.max(1, params.maxRetries ?? 3);
  const systemInstruction = [
    'You are an expert LaTeX co-author. Return ONLY valid, compilable LaTeX code with no markdown explanation.',
    'Every \\begin{...} must have a matching \\end{...} and all curly braces { } must be balanced.',
    PERSONA_PROMPTS[params.settings.aiPersona] ?? PERSONA_PROMPTS.academic,
  ].join(' ');
  const contextText = (params.contextBlocks ?? []).slice(0, 6)
    .map((b) => `[${b.docTitle}${b.page ? ` p.${b.page}` : ''}]: ${b.text.slice(0, 1200)}`).join('\n\n');
  const basePrompt = params.mode === 'fix'
    ? `Fix the following LaTeX compilation error: ${params.compilerError || params.instruction}\n\nCurrent LaTeX:\n${params.currentLatex}`
    : [
        `Instruction: ${params.instruction}`,
        contextText ? `\nReference Context:\n${contextText}` : '',
        params.currentLatex ? `\nCurrent LaTeX excerpt:\n${params.currentLatex.slice(0, 4000)}` : '',
      ].join('\n');

  let lastCode = '';
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const prompt = attempt === 1
      ? basePrompt
      : `${basePrompt}\n\nCRITICAL: Your previous output had unbalanced \\begin/\\end environments or curly braces. Fix the syntax and return strictly balanced LaTeX.`;
    const raw = await callGeminiGenerate({
      apiKey: params.settings.geminiApiKey, model: params.settings.geminiModel,
      temperature: Math.min(params.settings.aiTemperature, 0.2), systemInstruction,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      callbacks: { signal: params.signal }, fetchImpl: params.fetchImpl,
    });
    lastCode = stripPageCitations(stripCodeFences(raw)).trim();
    if (lastCode && hasBalancedEnvironments(lastCode)) return { code: lastCode, isValid: true, attempts: attempt };
  }
  return {
    code: lastCode, isValid: false, attempts: maxRetries,
    warning: 'Generated LaTeX may have unbalanced environments or braces — please review before compiling.',
  };
}
