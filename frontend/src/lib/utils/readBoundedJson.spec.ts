import { describe, expect, it, vi } from 'vitest';
import { JsonReadLimit, readBoundedJson } from './readBoundedJson';

describe('readBoundedJson', () => {
  it('ReadBoundedJson_OverLimitAndSourceCancellationRejects_Expect_SizeFailureAndReleasedReader', async () => {
    // Arrange
    const max_bytes = 8;
    const cancel = vi.fn().mockRejectedValue(new Error('Source cancellation failed'));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(max_bytes + 1));
      },
      cancel,
    });

    // Act
    const result = readBoundedJson(body, max_bytes, new AbortController().signal);

    // Assert
    await expect(result).rejects.toBeInstanceOf(JsonReadLimit);
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it('ReadBoundedJson_SplitMultibyteCharacterAtExactLimit_Expect_DecodedJsonAndByteCount', async () => {
    // Arrange
    const bytes = new TextEncoder().encode('"ä"');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, 2));
        controller.enqueue(bytes.subarray(2));
        controller.close();
      },
    });
    const onComplete = vi.fn();

    // Act
    const result = await readBoundedJson(
      stream,
      bytes.length,
      new AbortController().signal,
      onComplete,
    );

    // Assert
    expect(result).toBe('ä');
    expect(onComplete).toHaveBeenCalledExactlyOnceWith(bytes.length);
    expect(stream.locked).toBe(false);
  });

  it.each(['already aborted', 'aborted while reading'])(
    'ReadBoundedJson_%s_Expect_CancelledSourceAndReleasedReader',
    async (timing) => {
      // Arrange
      const controller = new AbortController();
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>({ cancel });
      const reason = new Error('test cancellation');
      const max_bytes = 10;
      if (timing === 'already aborted') controller.abort(reason);

      // Act
      const result = readBoundedJson(body, max_bytes, controller.signal);
      if (timing === 'aborted while reading') controller.abort(reason);

      // Assert
      await expect(result).rejects.toBe(reason);
      expect(cancel).toHaveBeenCalledOnce();
      expect(body.locked).toBe(false);
    },
  );
});
