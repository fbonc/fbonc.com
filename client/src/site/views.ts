import { PERSON } from './config';
import { PROJECTS } from './content/projects';
import { WRITINGS, formatDate, type Writing } from './content/writings';

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function stagger(html: string): string {
  let i = 0;
  return html.replace(/<(h1|h2|p|div|nav|ul|a|ol)\b([^>]*?) data-rise/g, (_, tag, rest) => `<${tag}${rest} style="--i:${i++}"`);
}

export function homeRail(): string {
  const about = PERSON.about.map((line) => `<p>${prose(line)}</p>`).join('');

  return stagger(`
    <h1 class="name" data-rise>${escape(PERSON.name)}</h1>
    <div class="about" data-rise>${about}</div>
    <nav class="index" data-rise>
      <ul class="sections" aria-label="Sections">
        <li><a class="section" href="/work" data-link>Notable Work</a></li>
        <li><a class="section" href="/writings" data-link>Writing</a></li>
      </ul>
      <ul class="elsewhere" aria-label="Elsewhere">
        ${PERSON.links.map(elsewhereLink).join('')}
      </ul>
    </nav>
  `);
}

/** Profiles open in a new tab; an email address opens the mail app, and shows itself on hover. */
function elsewhereLink(l: { label: string; href: string }): string {
  const mail = l.href.startsWith('mailto:');
  const attrs = mail ? ` title="${escape(l.href.slice(7))}"` : ' target="_blank" rel="noopener"';

  return `<li><a href="${l.href}"${attrs}>${escape(l.label)}</a></li>`;
}

/** Escaped text with `[words](href)` links: the site's own pages route in place, anything else opens a new tab. */
function prose(text: string): string {
  return escape(text).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, words: string, href: string) => {
    const page = /^\/[^.]*$/.test(href);
    return `<a href="${href}"${page ? ' data-link' : ' target="_blank" rel="noopener"'}>${words}</a>`;
  });
}

function header(title: string): string {
  return `
    <a class="home" href="/" data-link data-rise>${escape(PERSON.name)}</a>
    <h2 class="section-title" data-rise>${title}</h2>`;
}

/** What a section shows while it has nothing in it. */
function toBeAdded(title: string): string {
  return stagger(`
    ${header(title)}
    <p class="empty" data-rise>To be added</p>
  `);
}

export function writingsRail(current: string): string {
  if (!WRITINGS.length) return toBeAdded('Writing');

  const items = WRITINGS.map((w) => `
    <li>
      <a class="row" href="/writings/${w.slug}" data-link${w.slug === current ? ' aria-current="page"' : ''}>
        <span class="row-title">${escape(w.title)}</span>
        <span class="row-meta">${w.date.slice(0, 4)}</span>
      </a>
    </li>`).join('');

  return stagger(`
    ${header('Writing')}
    <ul class="rows" data-rise>${items}</ul>
  `);
}

export function workRail(focus: number): string {
  if (!PROJECTS.length) return toBeAdded('Notable Work');

  const items = PROJECTS.map((p, i) => {
    const links = (p.links ?? []).map((l) => `<a href="${l.href}" target="_blank" rel="noopener">${escape(l.label)}</a>`).join(', ');
    const description = p.description.map((d) => `<p>${escape(d)}</p>`).join('');
    const on = i === focus;

    return `
      <li class="project${on ? ' is-focus' : ''}">
        <a class="row" href="/work/${p.slug}" data-link${on ? ' aria-current="page"' : ''}>
          <span class="row-title">${escape(p.name)}</span>
          <span class="row-meta">${escape(p.year)}</span>
        </a>
        <p class="project-summary">${escape(p.summary)}</p>
        <div class="project-more"${on ? '' : ' aria-hidden="true"'}>
          <div>
            ${description}
            <p class="project-meta">${escape(p.role)}${links ? ` · ${links}` : ''}</p>
          </div>
        </div>
      </li>`;
  }).join('');

  return stagger(`
    ${header('Notable Work')}
    <ul class="rows" data-rise>${items}</ul>
    <p class="hint" data-rise>↑ ↓ to browse, drag to turn</p>
  `);
}

export function articleHtml(w: Writing): string {
  return `
    <p class="article-meta">${formatDate(w.date)}</p>
    <h1>${escape(w.title)}</h1>
    <div class="article-body">${w.html}</div>
  `;
}
