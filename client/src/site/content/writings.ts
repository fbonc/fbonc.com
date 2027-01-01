import { renderMarkdown } from './markdown';

export type Writing = { slug: string; title: string; date: string; html: string; minutes: number };

const files = import.meta.glob('./writings/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

function parse(path: string, raw: string): Writing {
  const [, front = '', body = raw] = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [];
  const meta = Object.fromEntries(front.split('\n').map((line) => {
    const at = line.indexOf(':');
    return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
  }));

  return {
    slug: path.replace(/^.*\/(.*)\.md$/, '$1'),
    title: meta.title ?? 'Untitled',
    date: meta.date ?? '',
    html: renderMarkdown(body),
    minutes: Math.max(1, Math.round(body.split(/\s+/).length / 230)),
  };
}

/** Every .md file in ./writings, newest first. None yet: the Writing page says so until there are. */
export const WRITINGS: Writing[] = Object.entries(files)
  .map(([path, raw]) => parse(path, raw))
  .sort((a, b) => b.date.localeCompare(a.date));

export function formatDate(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
}
