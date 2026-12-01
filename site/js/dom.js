// Kleine DOM-helper: alles via textContent en attributen, nooit innerHTML (bronteksten zijn onbetrouwbaar).
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    if (props.class) el.className = props.class;
    if (props.text !== undefined) el.textContent = props.text;
    if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) { if (v === undefined || v === false) continue; el.setAttribute(k, v === true ? '' : String(v)); }
    if (props.on) for (const [k, fn] of Object.entries(props.on)) el.addEventListener(k, fn);
    if (props.data) for (const [k, v] of Object.entries(props.data)) el.dataset[k] = v;
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}
export const link = (label, href, cls = '') => h('a', { class: cls, text: label, attrs: { href, target: '_blank', rel: 'noopener noreferrer' } });
