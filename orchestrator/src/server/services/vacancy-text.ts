export function readableText(element: Element) {
  const root = element.cloneNode(true) as Element;
  root
    .querySelectorAll("script,style,svg,noscript,button,form")
    .forEach((n) => {
      n.remove();
    });
  root.querySelectorAll("br").forEach((n) => {
    n.replaceWith("\n");
  });
  root
    .querySelectorAll("p,div,section,article,li,h1,h2,h3,h4,h5,tr,ul,ol")
    .forEach((n) => {
      n.before(n.tagName === "LI" ? "\n• " : "\n");
      n.after("\n");
    });
  return (root.textContent || "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
