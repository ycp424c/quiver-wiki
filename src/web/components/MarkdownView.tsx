import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useNavigate } from 'react-router-dom'
import { buildWikiBrowserHref } from '../lib/wiki-navigation'

function resolveWikiPath(name: string): string {
  const normalized = name.trim().replace(/ /g, '-').toLowerCase()
  if (name.includes('/')) {
    return `${name.replace(/^\//, '')}.md`.replace(/\.md\.md$/, '.md')
  }
  return `topics/${normalized}.md`
}

export default function MarkdownView({ content }: { content: string }) {
  const navigate = useNavigate()
  const processedContent = content
    .replace(/\[\[([^\]]+)\]\]/g, (_match, name: string) => `[${name}](wiki:${name})`)
    .replace(
      /\[((?:topics|entities|analyses|comparisons)\/[^\]\s]+\.md)\](?!\()/g,
      (_match, pagePath: string) => `[${pagePath}](wiki:${pagePath})`,
    )

  return (
    <div className="space-y-4 leading-7 text-slate-700">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h1 className="text-3xl font-semibold text-slate-950">{children}</h1>,
          h2: ({ children }) => <h2 className="pt-4 text-2xl font-semibold text-slate-900">{children}</h2>,
          h3: ({ children }) => <h3 className="pt-3 text-xl font-semibold text-slate-900">{children}</h3>,
          p: ({ children }) => <p>{children}</p>,
          ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
          li: ({ children }) => <li>{children}</li>,
          code: ({ inline, children }) =>
            inline ? (
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-sm text-slate-900">{children}</code>
            ) : (
              <code className="block overflow-x-auto rounded-xl bg-slate-950 px-4 py-3 text-sm text-slate-100">
                {children}
              </code>
            ),
          blockquote: ({ children }) => (
            <blockquote className="border-l-4 border-slate-300 pl-4 italic text-slate-600">{children}</blockquote>
          ),
          a: ({ href, children }) => {
            if (href?.startsWith('wiki:')) {
              const page = resolveWikiPath(href.replace('wiki:', ''))
              return (
                <button
                  type="button"
                  className="text-sky-700 underline underline-offset-4"
                  onClick={() => navigate(buildWikiBrowserHref(page))}
                >
                  {children}
                </button>
              )
            }

            return (
              <a className="text-sky-700 underline underline-offset-4" href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            )
          },
        }}
      >
        {processedContent}
      </ReactMarkdown>
    </div>
  )
}
