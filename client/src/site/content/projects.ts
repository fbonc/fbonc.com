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

/** Empty for now: the Notable Work page says so until there's something here. */
export const PROJECTS: Project[] = [];
