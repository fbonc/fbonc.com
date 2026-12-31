// Small builders for the panel's controls. Each control reads its value through `get`, so `refresh()` brings every
// control in line after something else (a drag on the page, a trim) changed the values.

const refreshers: (() => void)[] = [];

export function refresh(): void {
  for (const r of refreshers) r();
}

type Props = Partial<Record<string, string | number | boolean>>;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  node.append(...children);

  return node;
}

export function section(title: string, ...children: Node[]): HTMLElement {
  return el('details', { class: 'section', open: true }, el('summary', { text: title }), ...children);
}

export function slider(label: string, o: { min: number; max: number; step: number; get: () => number; set: (v: number) => void; hint?: string }): HTMLElement {
  const range = el('input', { type: 'range', min: o.min, max: o.max, step: o.step });
  const number = el('input', { type: 'number', step: o.step });
  const sync = () => {
    range.value = String(o.get());
    number.value = String(round(o.get(), o.step));
  };
  range.addEventListener('input', () => {
    o.set(Number(range.value));
    number.value = String(round(Number(range.value), o.step));
  });
  number.addEventListener('change', () => {
    o.set(Number(number.value));
    range.value = number.value;
  });
  refreshers.push(sync);
  sync();

  return el('label', { class: 'row', title: o.hint ?? '' }, el('span', { text: label }), range, number);
}

export function select<T extends string>(label: string, options: Record<T, string>, get: () => T, set: (v: T) => void): HTMLElement {
  const node = el('select', {}, ...Object.entries(options).map(([value, text]) => el('option', { value, text: String(text) })));
  node.addEventListener('change', () => set(node.value as T));
  refreshers.push(() => (node.value = get()));
  node.value = get();

  return el('label', { class: 'row' }, el('span', { text: label }), node);
}

export function text(label: string, get: () => string, set: (v: string) => void, placeholder = ''): HTMLElement {
  const node = el('input', { type: 'text', placeholder });
  node.addEventListener('input', () => set(node.value));
  refreshers.push(() => (node.value = get()));
  node.value = get();

  return el('label', { class: 'row' }, el('span', { text: label }), node);
}

export function check(label: string, get: () => boolean, set: (v: boolean) => void): HTMLElement {
  const node = el('input', { type: 'checkbox' });
  node.addEventListener('change', () => set(node.checked));
  refreshers.push(() => (node.checked = get()));
  node.checked = get();

  return el('label', { class: 'row check' }, node, el('span', { text: label }));
}

export function button(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const node = el('button', { type: 'button', class: cls, text: label });
  node.addEventListener('click', onClick);

  return node;
}

export function choice<T extends string>(options: Record<T, string>, get: () => T, set: (v: T) => void): HTMLElement {
  const group = el('div', { class: 'choice' });
  const buttons = (Object.entries(options) as [T, string][]).map(([value, label]) => {
    const b = button(label, () => {
      set(value);
      sync();
    });
    b.dataset.value = value;
    return b;
  });
  const sync = () => buttons.forEach((b) => b.classList.toggle('is-on', b.dataset.value === get()));
  group.append(...buttons);
  refreshers.push(sync);
  sync();

  return group;
}

function round(v: number, step: number): number {
  const digits = Math.max(0, Math.ceil(-Math.log10(step)));
  return Number(v.toFixed(digits));
}
