/**
 * A varied label for eyes, with today's plain word for screen readers, so nothing is announced when
 * the label changes.
 */
export function PixelWord({
  word,
  plain,
}: {
  readonly word: string | null;
  readonly plain: string;
}) {
  if (word === null) return plain;
  return (
    <>
      <span className="sr-only">{plain}</span>
      {/* align-top: a mono font with other line metrics (Linux has no SF Mono) must not make the row taller. */}
      <span aria-hidden data-pixel-word className="font-mono align-top">
        {word}
        <span className="opacity-60">..</span>
      </span>
    </>
  );
}
