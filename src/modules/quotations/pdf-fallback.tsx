import "server-only";
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";

type Block =
  | { kind: "heading"; text: string }
  | { kind: "row"; cells: string[] }
  | { kind: "text"; text: string };

const ENTITY_MAP: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  middot: "·",
  bull: "•",
};

function decodeEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITY_MAP[name.toLowerCase()] ?? m);
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function extractBlocks(html: string): Block[] {
  const cleaned = html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ");
  const blocks: Block[] = [];
  const tokenRe = /<(h[1-3]|tr|li|p|div)[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(cleaned)) !== null) {
    const tag = match[1].toLowerCase();
    const inner = match[2];
    if (tag === "div" && /<(h[1-3]|tr|li|p|table|div)\b/i.test(inner)) continue;
    if (tag === "tr") {
      const cells = Array.from(inner.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi))
        .map((c) => stripTags(c[1]))
        .filter(Boolean);
      if (cells.length) blocks.push({ kind: "row", cells });
      continue;
    }
    const text = stripTags(inner);
    if (!text) continue;
    if (tag.startsWith("h")) blocks.push({ kind: "heading", text });
    else blocks.push({ kind: "text", text: tag === "li" ? `• ${text}` : text });
  }
  if (blocks.length === 0) {
    const plain = stripTags(cleaned);
    if (plain) blocks.push({ kind: "text", text: plain });
  }
  return blocks;
}

const styles = StyleSheet.create({
  page: { padding: 32, fontSize: 10, fontFamily: "Helvetica", color: "#18181b", lineHeight: 1.45 },
  heading: { fontSize: 13, fontFamily: "Helvetica-Bold", marginTop: 10, marginBottom: 4, color: "#111827" },
  text: { marginBottom: 4, color: "#374151" },
  row: { flexDirection: "row", justifyContent: "space-between", gap: 8, paddingVertical: 4, borderBottom: "1px solid #e5e7eb" },
  cell: { flex: 1, fontSize: 9.5, color: "#1f2937" },
});

/**
 * Pure-JS PDF fallback for environments without a headless Chromium binary.
 */
export async function renderHtmlFallbackPdf(html: string): Promise<Buffer> {
  const blocks = extractBlocks(html);
  const doc = (
    <Document>
      <Page size="A4" style={styles.page}>
        {blocks.map((b, i) => {
          if (b.kind === "heading") {
            return (
              <Text key={i} style={styles.heading}>
                {b.text}
              </Text>
            );
          }
          if (b.kind === "row") {
            return (
              <View key={i} style={styles.row} wrap={false}>
                {b.cells.map((cell, ci) => (
                  <Text key={ci} style={styles.cell}>
                    {cell}
                  </Text>
                ))}
              </View>
            );
          }
          return (
            <Text key={i} style={styles.text}>
              {b.text}
            </Text>
          );
        })}
      </Page>
    </Document>
  );
  const bytes = await renderToBuffer(doc);
  return Buffer.from(bytes);
}
