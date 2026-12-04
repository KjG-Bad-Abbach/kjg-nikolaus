export class JsonReadLimit extends Error {}

export async function readBoundedJson(
  body: ReadableStream<Uint8Array> | null,
  max_bytes: number,
  signal: AbortSignal,
  onComplete?: (size_bytes: number) => void,
): Promise<unknown> {
  const reader = body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let length_bytes = 0;
  let text = '';
  const cancel = (): void => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel);
  try {
    if (signal.aborted) cancel();
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) {
        onComplete?.(length_bytes);
        return JSON.parse(text + decoder.decode());
      }
      length_bytes += value.length;
      if (length_bytes > max_bytes) {
        cancel();
        throw new JsonReadLimit();
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}
