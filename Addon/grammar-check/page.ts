// Hands the text of the field in use to the panel, and puts corrections into it. It does nothing until the
// panel asks, and never looks at passwords.

interface Fix { at: number; old: string; to: string }

let field: HTMLElement | null = null;

function inUse(): HTMLElement | null {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  if (at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && /^(text|search)$/.test(at.type))) return at;
  return at instanceof HTMLElement && at.isContentEditable ? at : null;
}

/** The pieces of text in an editor, and where each one starts in the whole. */
function pieces(root: HTMLElement): { text: string; nodes: { node: Text; start: number }[] } {
  const nodes: { node: Text; start: number }[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let text = "";
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (node instanceof Text) {
      nodes.push({ node, start: text.length });
      text += node.data;
    } else if (text && !text.endsWith("\n") && /^(P|DIV|BR|LI|H[1-6]|BLOCKQUOTE|PRE)$/.test(node.nodeName)) {
      text += "\n";
    }
  }
  return { text, nodes };
}

function textOf(from: HTMLElement): string {
  return from instanceof HTMLTextAreaElement || from instanceof HTMLInputElement ? from.value : pieces(from).text;
}

function select(from: HTMLElement, start: number, end: number): boolean {
  if (from instanceof HTMLTextAreaElement || from instanceof HTMLInputElement) {
    from.setSelectionRange(start, end);
    return true;
  }
  const { nodes } = pieces(from);
  const place = (at: number) => nodes.find((n) => at >= n.start && at <= n.start + n.node.data.length);
  // The start belongs to the piece after a border, the end to the one before it.
  const first = nodes.find((n) => start >= n.start && start < n.start + n.node.data.length);
  const last = place(end);
  if (!first || !last) return false;
  document.getSelection()?.setBaseAndExtent(first.node, start - first.start, last.node, end - last.start);
  return true;
}

xgn.onMessage((message: { do: string; fix?: Fix }) => {
  if (message.do === "read") {
    field = inUse();
    return { text: field ? textOf(field) : String(document.getSelection() ?? ""), writes: field !== null };
  }
  if (message.do === "fix" && message.fix) {
    const { at, old, to } = message.fix;
    if (!field?.isConnected || textOf(field).slice(at, at + old.length) !== old) return false;
    field.focus();
    // As if it was typed: the site hears of it, and Ctrl+Z takes it back.
    return select(field, at, at + old.length) && document.execCommand("insertText", false, to);
  }
});
