import { describe, expect, it } from 'vitest';
import {
  consumeGeminiSseStream,
  generateValidatedLatex,
  streamGroundedAnswer,
  testGeminiApiKey,
} from '../src/core/ai';
import { DEFAULT_APP_SETTINGS } from '../src/core/types';

function makeSseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(encoder.encode(c));
      }
      controller.close();
    },
  });
}

describe('Direct Gemini AI client', () => {
  it('sends API key in x-goog-api-key header, never in URL query string', async () => {
    let seenUrl = '';
    let seenHeader = '';
    const mockFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenHeader = new Headers(init?.headers).get('x-goog-api-key') ?? '';
      return new Response('{}', { status: 200 });
    };

    const res = await testGeminiApiKey('AIzaTestKey', 'gemini-3.5-flash-lite', mockFetch);
    expect(res.valid).toBe(true);
    expect(seenUrl).not.toContain('AIzaTestKey');
    expect(seenUrl).toContain('/models/gemini-3.5-flash-lite');
    expect(seenHeader).toBe('AIzaTestKey');
  });

  it('streams SSE tokens and extracts cited pages', async () => {
    const stream = makeSseStream([
      'data: {"candidates":[{"content":{"parts":[{"text":"Transformers "}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"scale well [p. 3, p. 5]."}]}}]}\n\n',
    ]);

    const deltas: string[] = [];
    const text = await consumeGeminiSseStream(stream, (d) => deltas.push(d));
    expect(deltas).toEqual(['Transformers ', 'scale well [p. 3, p. 5].']);
    expect(text).toBe('Transformers scale well [p. 3, p. 5].');

    const mockFetch: typeof fetch = async () =>
      new Response(
        makeSseStream([
          'data: {"candidates":[{"content":{"parts":[{"text":"Answer [p. 2]."}]}}]}\n\n',
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      );

    const out = await streamGroundedAnswer({
      settings: { ...DEFAULT_APP_SETTINGS, geminiApiKey: 'AIzaKey' },
      question: 'What is the result?',
      history: [],
      contextBlocks: [{ docTitle: 'Paper', page: 2, text: 'Result is 99%.' }],
      fetchImpl: mockFetch,
    });
    expect(out.content).toBe('Answer [p. 2].');
    expect(out.citedPages).toEqual([2]);
  });

  it('retries unbalanced LaTeX generation until valid', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls += 1;
      const text =
        calls === 1
          ? '```latex\n\\begin{equation} x = 1\n```'
          : '```latex\n\\begin{equation} x = 1 \\end{equation}\n```';
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }),
        { status: 200 },
      );
    };

    const result = await generateValidatedLatex({
      settings: { ...DEFAULT_APP_SETTINGS, geminiApiKey: 'AIzaKey' },
      mode: 'latex',
      instruction: 'Add equation',
      currentLatex: '',
      fetchImpl: mockFetch,
    });

    expect(result.isValid).toBe(true);
    expect(result.attempts).toBe(2);
    expect(result.code).toBe('\\begin{equation} x = 1 \\end{equation}');
  });
});
