import OpenAI from 'openai';

const instruction = 'Trả lời ngắn gọn bằng tiếng Việt về bảo vệ môi trường. Không suy đoán dữ liệu quan trắc, cảnh báo thiên tai, số điện thoại hoặc tình trạng cứu hộ. Hướng dẫn liên hệ cơ quan có thẩm quyền nếu cần.';

export function assistantConfigured() {
  return Boolean(process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY);
}

export async function answerEnvironmentQuestion(question: string): Promise<string> {
  if (process.env.OPENAI_API_KEY) {
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 16000, maxRetries: 0 });
    const result = await client.responses.create({
      model: process.env.OPENAI_MODEL || 'gpt-5-mini', input: question, instructions: instruction,
      max_output_tokens: 550, store: false,
    });
    if (!result.output_text?.trim()) throw new Error('Empty response');
    return result.output_text;
  }
  const model = encodeURIComponent(process.env.GEMINI_MODEL || 'gemini-2.5-flash');
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY || '' },
    signal: AbortSignal.timeout(16000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instruction }] },
      contents: [{ parts: [{ text: question }] }],
      generationConfig: { maxOutputTokens: 600 },
    }),
  });
  if (!response.ok) throw new Error('Provider error');
  const result = await response.json();
  const text = result.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || '').join('');
  if (!text?.trim()) throw new Error('Empty response');
  return text;
}
