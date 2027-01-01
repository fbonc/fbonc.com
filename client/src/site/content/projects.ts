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
  {
    slug: 'ipsum',
    name: 'To be added',
    year: '2025',
    role: 'Dolor sit',
    summary: 'Excepteur sint occaecat cupidatat non proident.',
    description: [
      'Sunt in culpa qui officia deserunt mollit anim id est laborum. Sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium.',
      'Totam rem aperiam, eaque ipsa quae ab illo inventore veritatis et quasi architecto beatae vitae dicta sunt explicabo.',
    ],
    shape: 'helix',
  },
  {
    slug: 'dolor',
    name: 'To be added',
    year: '2025',
    role: 'Amet consectetur',
    summary: 'Nemo enim ipsam voluptatem quia voluptas sit aspernatur.',
    description: [
      'Neque porro quisquam est, qui dolorem ipsum quia dolor sit amet, consectetur, adipisci velit, sed quia non numquam eius modi tempora incidunt.',
      'Ut labore et dolore magnam aliquam quaerat voluptatem.',
    ],
    shape: 'knot',
  },
  {
    slug: 'sit-amet',
    name: 'To be added',
    year: '2024',
    role: 'Adipiscing',
    summary: 'Quis autem vel eum iure reprehenderit qui in ea voluptate.',
    description: [
      'At vero eos et accusamus et iusto odio dignissimos ducimus qui blanditiis praesentium voluptatum deleniti atque corrupti quos dolores.',
      'Et quas molestias excepturi sint occaecati cupiditate non provident, similique sunt in culpa.',
    ],
    shape: 'galaxy',
  },
  {
    slug: 'consectetur',
    name: 'To be added',
    year: '2023',
    role: 'Elit sed',
    summary: 'Temporibus autem quibusdam et aut officiis debitis.',
    description: [
      'Nam libero tempore, cum soluta nobis est eligendi optio cumque nihil impedit quo minus id quod maxime placeat facere possimus.',
      'Omnis voluptas assumenda est, omnis dolor repellendus.',
    ],
    shape: 'sphere',
  },
];
