import { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import katex from 'katex';
import 'katex/dist/katex.min.css';

marked.setOptions({
  breaks: true,
  gfm: true,
});

function renderMath(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
    });
  } catch {
    return tex;
  }
}

function preprocessMarkdownWithMath(input: string): { text: string; blocks: string[] } {
  const codeTokens: string[] = [];
  const mathBlocks: string[] = [];

  // 1. Temporarily mask fenced code blocks and inline code so $ inside code is untouched
  let text = input.replace(/```[\s\S]*?```|`[^`\n]+`/g, (m) => {
    const idx = codeTokens.push(m) - 1;
    return `@@FOSSAI_CODE_${idx}@@`;
  });

  // 2. Display math: $$...$$ and \[...\]
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => {
    const idx = mathBlocks.push(renderMath(tex, true)) - 1;
    return `\n\n@@FOSSAI_MATH_${idx}@@\n\n`;
  });
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => {
    const idx = mathBlocks.push(renderMath(tex, true)) - 1;
    return `\n\n@@FOSSAI_MATH_${idx}@@\n\n`;
  });

  // 3. Inline math: \(...\) and $...$ (avoid matching prices like "$5 and $10")
  text = text.replace(/\\\((.+?)\\\)/g, (_, tex) => {
    const idx = mathBlocks.push(renderMath(tex, false)) - 1;
    return `@@FOSSAI_MATH_${idx}@@`;
  });
  text = text.replace(/(?<!\$)\$(?!\s)((?:\\.|[^$\n\\])+?)(?<!\s)\$(?!\d)/g, (_, tex) => {
    const idx = mathBlocks.push(renderMath(tex, false)) - 1;
    return `@@FOSSAI_MATH_${idx}@@`;
  });

  // 4. Restore code blocks
  text = text.replace(/@@FOSSAI_CODE_(\d+)@@/g, (_, idx) => codeTokens[Number(idx)] ?? '');

  return { text, blocks: mathBlocks };
}

export function MarkdownView({ content }: { content: string }) {
  const html = useMemo(() => {
    const { text, blocks } = preprocessMarkdownWithMath(content || '');
    let raw = marked.parse(text) as string;
    // Restore rendered KaTeX HTML
    raw = raw.replace(/@@FOSSAI_MATH_(\d+)@@/g, (_, idx) => blocks[Number(idx)] ?? '');
    // Ensure all external links open in a new tab / external system browser
    raw = raw.replace(/<a\s+([^>]*href=["']https?:\/\/[^"']+["'][^>]*)>/gi, (match, attrs) => {
      if (/target=/i.test(attrs)) return match;
      return `<a ${attrs} target="_blank" rel="noopener noreferrer">`;
    });
    return DOMPurify.sanitize(raw, {
      ADD_ATTR: ['target', 'rel', 'aria-hidden', 'style', 'xmlns', 'encoding', 'display', 'viewBox', 'd', 'preserveAspectRatio', 'width', 'height', 'fill', 'stroke'],
      ADD_TAGS: ['math', 'semantics', 'mrow', 'mi', 'mn', 'mo', 'msup', 'msub', 'msubsup', 'mfrac', 'msqrt', 'mroot', 'mtext', 'mspace', 'mtable', 'mtr', 'mtd', 'annotation', 'svg', 'path', 'line'],
    });
  }, [content]);

  return (
    <div
      className="loci-prose"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
