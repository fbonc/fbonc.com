import type { ShapeName } from '../shapes';

export type Project = {
  slug: string;
  name: string;
  year: string;
  role: string;
  /** One line, shown for every project. */
  summary: string;
  /** Shown for the project in focus. */
  description: string[];
  shape: ShapeName;
  links?: { label: string; href: string }[];
};

export const PROJECTS: Project[] = [
  {
    slug: 'lorem',
    name: 'To be added',
    year: '2026',
    role: 'Lorem ipsum',
    summary: 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.',
    description: [
      'Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.',
      'Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.',
    ],
    shape: 'network',
    links: [{ label: 'Source', href: 'https://github.com/fbonc' }],
  },
];
