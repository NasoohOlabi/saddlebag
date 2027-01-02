type Span = { text: string; heading?: boolean; emphasis?: "bold" | "italic" };

export function replyText(content: string): Span[] {
  const spans: Span[] = [];
  for (const [index, line] of content.split(/\r?\n/).entries()) {
    if (index) spans.push({ text: "\n" });
    const heading = /^#{1,6}[ \t]+/.test(line);
    const body = heading ? line.replace(/^#{1,6}[ \t]+/, "") : line.replace(/^[-+*][ \t]+/, "• ");
    let start = 0;
    for (const match of body.matchAll(/(\*{1,2})(?![\s*])([^*]*?[^\s*])\1(?!\*)/g)) {
      if (body[match.index - 1] === "*") continue;
      if (match.index > start) spans.push({ text: body.slice(start, match.index), heading });
      spans.push({ text: match[2], heading, emphasis: match[1] === "**" ? "bold" : "italic" });
      start = match.index + match[0].length;
    }
    if (start < body.length) spans.push({ text: body.slice(start), heading });
  }
  return spans;
}
