export async function askAIAboutEnvironment(question: string): Promise<{ text: string }> {
  const response = await fetch('/api/assistant', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question }),
    signal: AbortSignal.timeout(25_000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Trợ lý tạm thời không khả dụng.');
  return data;
}
