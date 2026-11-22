import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { extractQrToken } from '../lib/attendanceService';

interface QrScannerProps {
  scannedToken: string;
  onScan: (token: string) => void;
  onReset: () => void;
  onSwitchToPin: () => void;
}

type CameraStatus = 'idle' | 'starting' | 'scanning' | 'verified' | 'error';

export function QrScanner({ scannedToken, onScan, onReset, onSwitchToPin }: QrScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [status, setStatus] = useState<CameraStatus>(scannedToken ? 'verified' : 'idle');
  const [errorMsg, setErrorMsg] = useState<string>('');

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    if (scannedToken) {
      stopCamera();
      setStatus('verified');
    } else if (status === 'verified') {
      setStatus('idle');
    }
  }, [scannedToken, status, stopCamera]);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const scanFrame = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !streamRef.current) return;

    if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'dontInvert',
        });
        if (code?.data) {
          const token = extractQrToken(code.data);
          if (token) {
            stopCamera();
            setStatus('verified');
            onScan(token);
            return;
          }
        }
      }
    }

    rafRef.current = requestAnimationFrame(scanFrame);
  }, [onScan, stopCamera]);

  const startCamera = async () => {
    setErrorMsg('');
    setStatus('starting');

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error');
      setErrorMsg('Camera access is not available in this browser. Use the 6-digit PIN instead.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setStatus('scanning');
      rafRef.current = requestAnimationFrame(scanFrame);
    } catch {
      stopCamera();
      setStatus('error');
      setErrorMsg('Camera permission was blocked or no camera was found. You can enter the 6-digit shop PIN instead.');
    }
  };

  return (
    <div className="flex flex-col items-center justify-center gap-gutter-md py-gutter-md">
      {/* Clean White-and-Black Camera Viewfinder Frame with Blue Corner Brackets */}
      <div className="relative w-56 h-56 bg-surface-canvas border border-outline rounded-md overflow-hidden flex flex-col items-center justify-center gap-gutter-sm">
        <video
          ref={videoRef}
          playsInline
          muted
          className={`absolute inset-0 w-full h-full object-cover ${
            status === 'scanning' ? 'block' : 'hidden'
          }`}
        />
        <canvas ref={canvasRef} className="hidden" />

        {/* Blue Corner Brackets */}
        <span
          className="pointer-events-none absolute top-3 left-3 w-6 h-6 border-t-2 border-l-2 border-primary rounded-tl-sm z-10"
          aria-hidden="true"
        />
        <span
          className="pointer-events-none absolute top-3 right-3 w-6 h-6 border-t-2 border-r-2 border-primary rounded-tr-sm z-10"
          aria-hidden="true"
        />
        <span
          className="pointer-events-none absolute bottom-3 left-3 w-6 h-6 border-b-2 border-l-2 border-primary rounded-bl-sm z-10"
          aria-hidden="true"
        />
        <span
          className="pointer-events-none absolute bottom-3 right-3 w-6 h-6 border-b-2 border-r-2 border-primary rounded-br-sm z-10"
          aria-hidden="true"
        />

        {status === 'verified' ? (
          <div className="relative z-10 flex flex-col items-center gap-gutter-sm px-4 text-center">
            <div className="w-14 h-14 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center">
              <span className="material-symbols-outlined text-[32px]" aria-hidden="true">
                check_circle
              </span>
            </div>
            <span className="font-label text-label-md text-on-surface">QR Code Scanned</span>
            <span className="font-mono text-mono-sm text-on-surface-variant">
              Ready to Check In / Out
            </span>
          </div>
        ) : status === 'scanning' ? (
          <div className="absolute bottom-2 inset-x-0 z-10 flex justify-center">
            <span className="px-2.5 py-0.5 rounded-full bg-surface/90 border border-outline font-label text-label-sm text-on-surface">
              Point at shop QR...
            </span>
          </div>
        ) : (
          <div className="relative z-10 flex flex-col items-center gap-gutter-sm px-4 text-center">
            <div className="w-16 h-16 rounded-md bg-surface border border-outline flex items-center justify-center">
              <span className="material-symbols-outlined text-[36px] text-on-surface" aria-hidden="true">
                qr_code_2
              </span>
            </div>
            <span className="font-label text-label-sm text-on-surface-variant">
              {status === 'starting' ? 'Starting camera...' : 'Camera ready'}
            </span>
          </div>
        )}
      </div>

      {/* Action Buttons below Viewfinder */}
      <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
        {status === 'verified' ? (
          <button
            type="button"
            onClick={() => {
              onReset();
              startCamera();
            }}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              refresh
            </span>
            <span>Scan Again</span>
          </button>
        ) : status === 'scanning' ? (
          <button
            type="button"
            onClick={() => {
              stopCamera();
              setStatus('idle');
            }}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              videocam_off
            </span>
            <span>Stop Camera</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={startCamera}
            disabled={status === 'starting'}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors duration-state-change disabled:opacity-60"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              photo_camera
            </span>
            <span>{status === 'starting' ? 'Opening Camera...' : 'Open Camera to Scan'}</span>
          </button>
        )}
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="max-w-sm rounded-md bg-surface-canvas border border-outline-strong px-gutter-md py-2.5 text-center flex flex-col items-center gap-1"
        >
          <p className="font-body text-body-sm text-on-surface">{errorMsg}</p>
          <button
            type="button"
            onClick={onSwitchToPin}
            className="font-label text-label-sm text-on-primary-container hover:underline underline-offset-4"
          >
            Switch to 6-Digit PIN
          </button>
        </div>
      ) : (
        <p className="font-body text-body-sm text-on-surface-variant text-center max-w-sm text-pretty">
          Scan the QR code displayed at the robotics shop entrance.
        </p>
      )}
    </div>
  );
}
