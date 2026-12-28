/** An element: el('p.quiet', { onclick }, child, …). A child that is a string becomes text. */
export function el(what, props, ...kids) {
  const [tag, ...cls] = what.split('.'), e = document.createElement(tag); e.className = cls.join(' ')
  const { color, ...rest } = props || {}; if (color) e.style.color = color
  Object.assign(e, rest); e.append(...kids.flat().filter((x) => x != null && x !== false)); return e
}
