import gallery from '../../public/compositions/index.json';
import type { ThemeName } from './themes';

/** `?theme=<name>` overrides it per visit. */
export const THEME: ThemeName = 'paper';

export const PERSON = {
  name: 'Felipe Bonchristiano',
  about: [
    'Brazilian-British second-year at [UIUC](https://illinois.edu/), studying Mathematics & Computer Science with a minor in Philosophy.',
    'I research uncertainty guarantees for healthcare AI in Professor Jimeng Sun\'s [SunLab](https://www.sunlab.org/).',
  ],

  links: [
    { label: 'LinkedIn', href: 'https://www.linkedin.com/fbonc' },
    { label: 'X', href: 'https://x.com/fboncc' },
    { label: 'GitHub', href: 'https://github.com/fbonc' },
    { label: 'Résumé', href: '/resume.pdf' },
    { label: 'Email', href: 'mailto:felipe.bonchristiano@outlook.com' },
  ],
};

/** Folders under public/compositions/, in order; the editor keeps this list. */
export const GALLERY: string[] = gallery.gallery;
