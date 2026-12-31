import '@fontsource-variable/manrope';
import '../site/site.css';
import './editor.css';

import { THEME } from '../site/config';
import { THEMES, applyTheme, type ThemeName } from '../site/themes';
import { newDoc, openDoc } from './doc';
import { editView } from './edit';
import { libraryView } from './library';
import { Preview } from './preview';
import { el } from './ui';

// The composition tools, apart from the site: the library (editor.html) and the editor (?edit=<name>, or ?new).
const params = new URLSearchParams(location.search);
const app = document.getElementById('app')!;
const canvas = document.getElementById('particles') as HTMLCanvasElement;

let themeName: ThemeName = THEME;
const requested = params.get('theme');
if (requested && requested in THEMES) themeName = requested as ThemeName;
applyTheme(THEMES[themeName]);

const editing = params.get('edit');

if (editing || params.has('new')) {
  document.documentElement.classList.add('editing');
  const preview = await Preview.create(canvas).catch((err) => {
    console.info('no live preview', err);
    return undefined;
  });

  if (editing) {
    await editView(app, preview, await openDoc(editing), themeName);
  } else {
    const input = el('input', { type: 'file', accept: 'image/*' });
    const start = async (file: File) => editView(app, preview, await newDoc(file), themeName);
    input.addEventListener('change', () => input.files?.[0] && void start(input.files[0]));
    addEventListener('dragover', (e) => e.preventDefault());
    addEventListener('drop', (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      if (file?.type.startsWith('image/')) void start(file);
    }, { once: true });
    app.replaceChildren(el('div', { class: 'start' },
      el('a', { href: 'editor.html', class: 'back', text: '← Library' }),
      el('h1', { text: 'New composition' }),
      el('p', { text: 'Drop an image anywhere, or choose one.' }),
      input,
    ));
  }
} else {
  document.documentElement.classList.add('library');
  await libraryView(app, canvas, THEMES[themeName]);
}
