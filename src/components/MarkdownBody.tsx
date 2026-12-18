import { Fragment, useMemo, type ReactNode } from 'react';
import { MathTex } from './MathTex';
import {
  parseMarkdown,
  type BlockNode,
  type InlineNode,
  type ListItem,
} from '../lib/markdown';
import { HeadingSlugger, inlineText } from '../lib/helpDocs';

interface MarkdownBodyProps {
  children: string;
  /**
   * Shift markdown heading levels down by this offset (clamped at <h6>) so
   * headings inside a statement don't collide with the page's <h1>/<h2>
   * outline. Visual sizing still tracks the original markdown depth via
   * `data-md-depth`.
   */
  headingOffset?: number;
  /**
   * Give each heading GitHub's anchor id (lib/helpDocs), so `#…` links into
   * a long document work. Off for statements (ids would repeat across tasks).
   */
  headingIds?: boolean;
}

interface RenderOptions {
  headingOffset: number;
  slugger: HeadingSlugger | null;
}


function renderInline(nodes: InlineNode[]): ReactNode[] {
  return nodes.map((node, idx) => {
    switch (node.type) {
      case 'text':
        return <Fragment key={idx}>{node.value}</Fragment>;
      case 'code':
        return <code key={idx}>{node.value}</code>;
      case 'strong':
        return <strong key={idx}>{renderInline(node.children)}</strong>;
      case 'em':
        return <em key={idx}>{renderInline(node.children)}</em>;
      case 'break':
        return <br key={idx} />;
      case 'math':
        return <MathTex key={idx} tex={node.tex} display={node.display} />;
      case 'link': {
        const isExternal = node.href.startsWith('http://') || node.href.startsWith('https://');
        return (
          <a
            key={idx}
            href={node.href}
            {...(isExternal ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            {renderInline(node.children)}
          </a>
        );
      }
      case 'image':
        return <img key={idx} src={node.src} alt={node.alt} />;
    }
  });
}

function renderListItem(item: ListItem, key: number, opts: RenderOptions): ReactNode {
  const { children } = item;
  // Unwrap a leading paragraph when the item is tight (a single paragraph, or a
  // paragraph followed only by nested lists) so CSS like `.markdown-body li > ul`
  // matches cleanly without extra paragraph margins.
  if (
    children.length > 0 &&
    children[0].type === 'paragraph' &&
    children.slice(1).every((b) => b.type === 'list')
  ) {
    return (
      <li key={key}>
        {renderInline(children[0].children)}
        {children.length > 1 ? renderBlocks(children.slice(1), opts) : null}
      </li>
    );
  }
  return <li key={key}>{renderBlocks(children, opts)}</li>;
}

function renderBlocks(blocks: BlockNode[], opts: RenderOptions): ReactNode[] {
  return blocks.map((block, idx) => {
    switch (block.type) {
      case 'heading': {
        const content = renderInline(block.children);
        const level = Math.min(6, Math.max(1, block.depth + opts.headingOffset));
        const depthAttr = block.depth;
        const id = opts.slugger ? opts.slugger.slug(inlineText(block.children)) : undefined;
        switch (level) {
          case 1:
            return (
              <h1 key={idx} id={id} data-md-depth={depthAttr}>
                {content}
              </h1>
            );
          case 2:
            return (
              <h2 key={idx} id={id} data-md-depth={depthAttr}>
                {content}
              </h2>
            );
          case 3:
            return (
              <h3 key={idx} id={id} data-md-depth={depthAttr}>
                {content}
              </h3>
            );
          case 4:
            return (
              <h4 key={idx} id={id} data-md-depth={depthAttr}>
                {content}
              </h4>
            );
          case 5:
            return (
              <h5 key={idx} id={id} data-md-depth={depthAttr}>
                {content}
              </h5>
            );
          default:
            return (
              <h6 key={idx} id={id} data-md-depth={depthAttr}>
                {content}
              </h6>
            );
        }
      }
      case 'paragraph':
        return <p key={idx}>{renderInline(block.children)}</p>;
      case 'code':
        return (
          <pre key={idx} tabIndex={0}>
            <code className={block.lang ? `language-${block.lang}` : undefined}>{block.value}</code>
          </pre>
        );
      case 'hr':
        return <hr key={idx} />;
      case 'math':
        return (
          <div key={idx} className="math-block">
            <MathTex tex={block.tex} display />
          </div>
        );
      case 'blockquote':
        return <blockquote key={idx}>{renderBlocks(block.children, opts)}</blockquote>;
      case 'list':
        return block.ordered ? (
          <ol key={idx} start={block.start}>
            {block.items.map((item, itemIdx) => renderListItem(item, itemIdx, opts))}
          </ol>
        ) : (
          <ul key={idx}>
            {block.items.map((item, itemIdx) => renderListItem(item, itemIdx, opts))}
          </ul>
        );
      case 'table':
        return (
          <table key={idx}>
            <thead>
              <tr>
                {block.header.map((cell, cIdx) => (
                  <th
                    key={cIdx}
                    scope="col"
                    style={block.align[cIdx] ? { textAlign: block.align[cIdx] } : undefined}
                  >
                    {renderInline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            {block.rows.length > 0 && (
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        style={block.align[cIdx] ? { textAlign: block.align[cIdx] } : undefined}
                      >
                        {renderInline(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        );
    }
  });
}

export function MarkdownBody({ children, headingOffset = 0, headingIds = false }: MarkdownBodyProps) {
  const blocks = useMemo(() => parseMarkdown(children), [children]);
  return <>{renderBlocks(blocks, { headingOffset, slugger: headingIds ? new HeadingSlugger() : null })}</>;
}
