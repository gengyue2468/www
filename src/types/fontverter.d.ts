declare module "subset-font" {
  function subsetFont(
    font: Buffer,
    text: string,
    options?: { targetFormat?: "woff" | "woff2" | "truetype" | "sfnt"; preserveFeatures?: boolean; variationAxes?: Record<string, number> },
  ): Promise<Buffer>;
  export default subsetFont;
}

declare module "fontverter" {
  type Format = "truetype" | "sfnt" | "woff" | "woff2";
  function convert(buf: Buffer, toFormat: Format, fromFormat?: Format): Promise<Buffer>;
  export default { convert };
}
