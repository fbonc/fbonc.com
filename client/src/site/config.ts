import gallery from '../../public/compositions/index.json';
import type { ThemeName } from './themes';

/** `?theme=<name>` overrides it per visit. */
export const THEME: ThemeName = 'paper';

export const PERSON = {
  name: 'Felipe Bonchristiano',
  about: [
    'Lorem ipsum dolor sit amet, consectetur adipiscing elit at [Lorem Ipsum](https://example.com/), sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation.',
    'Duis aute irure dolor in reprehenderit in [voluptate](https://example.com/) velit esse cillum dolore, and previously at [Fugiat Nulla](https://example.com/), excepteur sint occaecat cupidatat.',
  ],

  links: [
    { label: 'LinkedIn', href: 'https://www.linkedin.com/' },
    { label: 'X', href: 'https://x.com/' },
    { label: 'GitHub', href: 'https://github.com/fbonc' },
    { label: 'Résumé', href: '/resume.pdf' },
  ],
};

/** Folders under public/compositions/, in order; the editor keeps this list. */
export const GALLERY: string[] = gallery.gallery;
