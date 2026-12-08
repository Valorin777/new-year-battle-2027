import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';

export default function QR({ value, label = 'Подключиться к игре', size = 300 }: { value: string; label?: string; size?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setError(false);
    if (canvas.current) QRCode.toCanvas(canvas.current, value, { width: size, margin: 2, color: { dark: '#142026', light: '#ffffff' }, errorCorrectionLevel: 'M' }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [value, size]);
  return <div className="show-qr"><canvas ref={canvas} role="img" aria-label={`${label}: ${value}`}/>{error && <span>Введите адрес вручную</span>}</div>;
}
