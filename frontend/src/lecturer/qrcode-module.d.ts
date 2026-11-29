// The one function used from the "qrcode" package (it ships no types of its own).
declare module "qrcode" {
  export function toDataURL(
    text: string,
    options?: { margin?: number; width?: number; errorCorrectionLevel?: "L" | "M" | "Q" | "H"; color?: { dark?: string; light?: string } },
  ): Promise<string>;
}
