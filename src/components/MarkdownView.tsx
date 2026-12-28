import { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({
  breaks: true,
  gfm: true,
});

export function MarkdownView({ content }: { content: string }) {
  const html = useMemo(() => {
    const raw = marked.parse(content || '') as string;
    return DOMPurify.sanitize(raw, { ADD_ATTR: ['target', 'rel'] });
  }, [content]);

  return (
    <div
      className="loci-prose"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
