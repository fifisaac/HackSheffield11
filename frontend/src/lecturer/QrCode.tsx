import QR from "qrcode";
import { useEffect, useState } from "react";

/** A QR code for `url`, drawn in this browser. Dark on white so every phone camera reads it. */
export default function QrCode({ url, size = 220, label }: { url: string; size?: number; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    QR.toDataURL(url, { margin: 1, width: size * 2, errorCorrectionLevel: "M", color: { dark: "#0f172a", light: "#ffffff" } })
      .then((data) => current && setSrc(data), () => current && setSrc(null));
    return () => {
      current = false;
    };
  }, [url, size]);
  return (
    <div className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200" style={{ width: size + 24 }}>
      {src ? (
        <img src={src} width={size} height={size} alt={label} className="block" />
      ) : (
        <div className="animate-pulse rounded-lg bg-slate-100 motion-reduce:animate-none" style={{ width: size, height: size }} aria-hidden />
      )}
    </div>
  );
}
