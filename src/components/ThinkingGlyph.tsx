export function ThinkingGlyph({ large = false }: { large?: boolean }) {
  return (
    <span className={`loci-thinking-glyph${large ? ' lg' : ''}`} aria-hidden="true">
      {Array.from({ length: 12 }).map((_, i) => (
        <span key={i} className="loci-thinking-dot" />
      ))}
    </span>
  );
}
