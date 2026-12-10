declare module "marked" {
  /** Only what the editor uses: Markdown text to HTML (marked 4, synchronous). */
  export const marked: { parse(src: string, options?: Record<string, unknown>): string };
}
