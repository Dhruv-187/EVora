import { useCallback, useEffect, useId, useRef, useState } from "react";
import jsQR from "jsqr";
import { Camera, ImageUp, Keyboard, ShieldAlert, StopCircle } from "lucide-react";
import { parseEvoraQr, type ParsedEvoraQr } from "./qrCodec";

export type QrScanSourceMethod = "qr_camera" | "qr_upload" | "manual_id";

export interface QrScannerProps {
  title: string;
  helperText?: string;
  expectedKind?: "charger" | "parcel" | "any";
  placeholder?: string;
  stationaryConfirmed: boolean;
  onStationaryChange?: (checked: boolean) => void;
  disabled?: boolean;
  onDetected: (parsed: ParsedEvoraQr, sourceMethod: QrScanSourceMethod) => void;
  resetToken?: number | string;
}

/**
 * Real locally-bundled jsQR scanner supporting live rear-facing camera frames,
 * static image/photo QR upload, and explicitly identified manual ID fallback.
 * Requests camera strictly on explicit user gesture, verifies secure context,
 * captures no audio, debounces scans, and stops tracks on cancel/unmount/switch.
 */
export function QrScanner({
  title,
  helperText,
  expectedKind = "any",
  placeholder = "EVORA:CHARGER:CS-12 or EVORA:ORDER-1024",
  stationaryConfirmed,
  onStationaryChange,
  disabled = false,
  onDetected,
  resetToken,
}: QrScannerProps) {
  const inputId = useId();
  const manualId = useId();
  const safetyId = useId();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScanTsRef = useRef<number>(0);
  const scanSessionRef = useRef<number>(0);

  const [cameraActive, setCameraActive] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [manualValue, setManualValue] = useState("");
  const [prevResetToken, setPrevResetToken] = useState(resetToken);

  if (resetToken !== prevResetToken) {
    setPrevResetToken(resetToken);
    setErrorMessage(null);
    setStatusMessage(null);
    setCameraActive(false);
  }

  const stopCameraTracksOnly = useCallback(() => {
    scanSessionRef.current += 1;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    stopCameraTracksOnly();
    setCameraActive(false);
  }, [stopCameraTracksOnly]);

  useEffect(() => {
    return () => {
      stopCameraTracksOnly();
    };
  }, [resetToken, stopCameraTracksOnly]);

  const handleDecodedString = useCallback(
    (rawText: string, method: QrScanSourceMethod) => {
      if (!stationaryConfirmed) {
        setErrorMessage("Confirm the vehicle is parked safely before submitting a scan.");
        return;
      }
      const parsed = parseEvoraQr(rawText);
      if (parsed.kind === "invalid") {
        setErrorMessage(parsed.reason);
        return;
      }
      if (expectedKind !== "any" && parsed.kind !== expectedKind) {
        setErrorMessage(
          expectedKind === "charger"
            ? "Expected a charger QR code (EVORA:CHARGER:<ID>)."
            : "Expected a parcel QR code (EVORA:ORDER-<ID>)."
        );
        return;
      }
      setErrorMessage(null);
      setStatusMessage(
        `Decoded ${parsed.raw} via ${
          method === "qr_camera"
            ? "camera QR"
            : method === "qr_upload"
            ? "QR image upload"
            : "manual ID entry (fallback)"
        }.`
      );
      stopCamera();
      onDetected(parsed, method);
    },
    [expectedKind, onDetected, stationaryConfirmed, stopCamera]
  );

  const startCamera = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    if (!stationaryConfirmed) {
      setErrorMessage("Confirm the vehicle is stationary before activating the camera.");
      return;
    }
    const isLocalhost =
      window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    if (!window.isSecureContext && !isLocalhost) {
      setErrorMessage(
        "Camera scanning requires HTTPS or localhost. Use Upload QR photo or manual ID entry."
      );
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMessage(
        "Camera API unavailable in this browser. Upload a QR image or use manual ID entry."
      );
      return;
    }

    stopCamera();
    const session = scanSessionRef.current;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (session !== scanSessionRef.current) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      streamRef.current = stream;
      setCameraActive(true);

      // Attach stream after state commits
      requestAnimationFrame(async () => {
        const video = videoRef.current;
        if (!video || session !== scanSessionRef.current) return;
        video.srcObject = stream;
        try {
          await video.play();
        } catch {
          stopCamera();
          setErrorMessage("Could not start video preview. Upload a QR image instead.");
          return;
        }

        const scanFrame = () => {
          if (session !== scanSessionRef.current || !streamRef.current) return;
          const v = videoRef.current;
          const canvas = canvasRef.current;
          if (v && canvas && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
            const now = performance.now();
            if (now - lastScanTsRef.current >= 280) {
              lastScanTsRef.current = now;
              canvas.width = v.videoWidth;
              canvas.height = v.videoHeight;
              const ctx = canvas.getContext("2d", { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
                const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                  inversionAttempts: "attemptBoth",
                });
                if (decoded?.data) {
                  handleDecodedString(decoded.data, "qr_camera");
                  return;
                }
              }
            }
          }
          rafRef.current = window.requestAnimationFrame(scanFrame);
        };

        rafRef.current = window.requestAnimationFrame(scanFrame);
      });
    } catch {
      if (session === scanSessionRef.current) {
        stopCamera();
        setErrorMessage(
          "Camera permission denied or unavailable. Use Upload QR photo or manual ID entry below."
        );
      }
    }
  };

  const handleImageUpload = async (file: File | undefined) => {
    if (!file) return;
    setErrorMessage(null);
    setStatusMessage(null);
    stopCamera();

    if (!stationaryConfirmed) {
      setErrorMessage("Confirm the vehicle is stationary before processing a QR image.");
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Unreadable image file."));
        el.src = objectUrl;
      });
      const width = img.naturalWidth || 400;
      const height = img.naturalHeight || 400;
      const canvas = canvasRef.current ?? document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        setErrorMessage("Canvas decoding unavailable in this browser.");
        return;
      }
      // White backing ensures transparent PNG/SVG QR images decode crisply
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const imgData = ctx.getImageData(0, 0, width, height);
      const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
        inversionAttempts: "attemptBoth",
      });
      if (!decoded?.data) {
        setErrorMessage("No readable QR code found in that image. Try a clearer photo or manual ID.");
        return;
      }
      handleDecodedString(decoded.data, "qr_upload");
    } catch {
      setErrorMessage("Uploaded file could not be decoded as a QR image.");
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  return (
    <section
      aria-label={title}
      className="space-y-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4"
    >
      <div>
        <h3 className="text-[16px] font-semibold text-[var(--text-primary)]">{title}</h3>
        {helperText && (
          <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{helperText}</p>
        )}
      </div>

      {/* Mandatory stationary guard */}
      <label
        htmlFor={safetyId}
        className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-[8px] border border-[#f3d19e] bg-[var(--status-warning-surface)] p-3 text-[12px] text-[var(--status-warning-text)]"
      >
        <input
          id={safetyId}
          type="checkbox"
          checked={stationaryConfirmed}
          disabled={disabled}
          onChange={(e) => onStationaryChange?.(e.target.checked)}
          className="h-5 w-5 shrink-0 accent-[#087f7b]"
        />
        <span>
          <strong className="inline-flex items-center gap-1">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            Stationary confirmation required:
          </strong>{" "}
          Vehicle is parked safely off the carriageway before camera scanning or custody confirmation.
        </span>
      </label>

      {/* Camera preview */}
      <canvas ref={canvasRef} className="hidden" aria-hidden="true" />
      {cameraActive && (
        <div className="space-y-2 rounded-[8px] border border-[var(--border-strong)] bg-[#0f1f2b] p-2">
          <video
            ref={videoRef}
            muted
            playsInline
            className="max-h-[240px] w-full rounded-[6px] bg-[#0f1f2b] object-cover"
          />
          <button
            type="button"
            onClick={stopCamera}
            className="touch-target inline-flex w-full items-center justify-center gap-2 rounded-[8px] border border-white/25 bg-white/10 px-3 text-[13px] font-semibold text-white hover:bg-white/20"
          >
            <StopCircle className="h-4 w-4" />
            Stop camera
          </button>
        </div>
      )}

      {/* Primary hardware & photo actions */}
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={disabled || cameraActive}
          onClick={startCamera}
          className="touch-target inline-flex w-full items-center justify-center gap-2 rounded-[8px] bg-[var(--brand-action)] px-3 py-2.5 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-50"
        >
          <Camera className="h-4 w-4" />
          Scan with camera
        </button>

        <label
          htmlFor={inputId}
          className={`touch-target inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-[8px] border border-[var(--border-strong)] bg-white px-3 py-2.5 text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] ${
            disabled ? "pointer-events-none opacity-50" : ""
          }`}
        >
          <ImageUp className="h-4 w-4 text-[var(--brand-action)]" />
          Upload QR photo
          <input
            id={inputId}
            type="file"
            accept="image/*"
            disabled={disabled}
            onChange={(e) => {
              const f = e.target.files?.[0];
              void handleImageUpload(f);
              e.currentTarget.value = "";
            }}
            className="sr-only"
          />
        </label>
      </div>

      {/* Explicit Manual ID Fallback */}
      <div className="space-y-1.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
        <label
          htmlFor={manualId}
          className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--text-secondary)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
            Manual ID entry fallback
          </span>
          <span className="text-[11px] font-normal text-[var(--text-muted)]">
            Recorded explicitly as manual entry
          </span>
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={manualId}
            type="text"
            value={manualValue}
            disabled={disabled}
            placeholder={placeholder}
            autoComplete="off"
            onChange={(e) => setManualValue(e.target.value)}
            className="touch-target min-w-0 flex-1 rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-[13px] text-[var(--text-primary)]"
          />
          <button
            type="button"
            disabled={disabled || !manualValue.trim()}
            onClick={() => handleDecodedString(manualValue, "manual_id")}
            className="touch-target shrink-0 rounded-[8px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-4 text-[13px] font-semibold text-[var(--brand-action)] hover:bg-[#d8efe9] disabled:opacity-50"
          >
            Submit ID
          </button>
        </div>
      </div>

      {/* Accessible Feedback Region */}
      {errorMessage && (
        <div
          role="alert"
          className="rounded-[6px] border border-[#f5c2bf] bg-[var(--status-critical-surface)] px-3 py-2 text-[12px] font-medium text-[var(--status-critical-text)]"
        >
          {errorMessage}
        </div>
      )}
      {statusMessage && !errorMessage && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-[6px] border border-[#b6ded8] bg-[var(--status-success-surface)] px-3 py-2 text-[12px] font-medium text-[var(--status-success-text)]"
        >
          {statusMessage}
        </div>
      )}
    </section>
  );
}
