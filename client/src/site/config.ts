import type { ThemeName } from './themes';

/** The site's theme. Change this one line to restyle everything; `?theme=<name>` overrides it per visit. */
export const THEME: ThemeName = 'paper';

export const PERSON = {
  name: 'Felipe Bonchristiano',
  /** Paragraphs below the name; `[words](href)` makes a link. */
  about: [
    'Lorem ipsum dolor sit amet, consectetur adipiscing elit at [Lorem Ipsum](https://example.com/), sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation.',
    'Duis aute irure dolor in reprehenderit in [voluptate](https://example.com/) velit esse cillum dolore, and previously at [Fugiat Nulla](https://example.com/), excepteur sint occaecat cupidatat.',
  ],
  /** The line under the sections: where else to find me. */
  elsewhere: 'Also on [LinkedIn](https://www.linkedin.com/), [X](https://x.com/) and [GitHub](https://github.com/fbonc), and there’s a [résumé](/resume.pdf).',
};

/** The stipple gallery, in order: folders under public/compositions/. */
export const GALLERY = ['wave', 'horse', 'rhinoceros', 'saturn'];
