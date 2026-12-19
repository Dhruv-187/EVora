import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Download } from "lucide-react";

/** Generates a real scannable QR code data URL via bundled `qrcode` for printable/second-screen demo tests. */
export function DemoLabel({
  code,
  title,
  subtitle,
  compact = false,
}: {
  code: string;
  title: string;
  subtitle: string;
  compact?: boolean;
}) {
  const [dataUrl, setDataUrl] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    void QRCode.toDataURL(code, {
      width: 240,
      margin: 2,
      color: { dark: "#102430", light: "#ffffff" },
      errorCorrectionLevel: "M",
    }).then((url) => {
      if (!cancelled) setDataUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [code]);

  return (
    <div className="flex flex-col items-center rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-center">
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={`QR code for ${code}`}
          className={`${compact ? "h-28 w-28" : "h-36 w-36"} rounded-[6px] border border-[var(--border-subtle)] bg-white p-1.5`}
        />
      ) : (
        <div
          className={`${compact ? "h-28 w-28" : "h-36 w-36"} animate-pulse rounded-[6px] bg-slate-200`}
        />
      )}
      <div className="mt-2 text-[13px] font-semibold text-[var(--text-primary)]">{title}</div>
      <div className="text-[11px] text-[var(--text-secondary)]">{subtitle}</div>
      <code className="mt-1 rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-[var(--brand-action)]">
        {code}
      </code>
      {dataUrl && (
        <a
          href={dataUrl}
          download={`${code.replace(/[^A-Z0-9-]/gi, "_")}.png`}
          className="mt-2 inline-flex min-h-[34px] items-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-elevated)]"
        >
          <Download className="h-3.5 w-3.5 text-[var(--brand-action)]" />
          Download PNG for QR upload test
        </a>
      )}
    </div>
  );
}
