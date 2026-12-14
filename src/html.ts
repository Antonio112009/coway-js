/** Read only the tags and attributes used by IoCare. */
import { parse, type DefaultTreeAdapterMap } from "parse5";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

function* walk(root: Node): Generator<Node> {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node) break;
    yield node;
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) {
        stack.push(node.childNodes[i]);
      }
    }
  }
}

export function elements(root: Node, tag: string): Element[] {
  return Array.from(walk(root)).filter(
    (node): node is Element => "tagName" in node && node.tagName === tag,
  );
}

export function textContent(root: Node): string {
  let text = "";
  for (const node of walk(root)) {
    if ("value" in node) text += node.value;
  }
  return text;
}

export function attribute(element: Element, name: string): string | undefined {
  return element.attrs.find((attr) => attr.name === name)?.value;
}

export function formAction(root: Node, id: string): string | undefined {
  const form = elements(root, "form").find((el) => attribute(el, "id") === id);
  return form && attribute(form, "action");
}

export { parse };
