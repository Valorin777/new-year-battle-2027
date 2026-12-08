import type { CSSProperties } from 'react';

export default function Emblem({ name = 'diamond', color, className = '' }: { name?: string; color?: string; className?: string }) {
  const style = color ? { color } as CSSProperties : undefined;
  const kind = /citrus|orange|sun/.test(name) ? 'citrus' : /moon|midnight|night/.test(name) ? 'midnight' : /wave|sound/.test(name) ? 'wave' : /mountain/.test(name) ? 'mountain' : /orbit/.test(name) ? 'orbit' : /bolt/.test(name) ? 'bolt' : /star|signal|polar/.test(name) ? 'star' : 'diamond';
  return <svg viewBox="0 0 48 48" className={`team-emblem ${className}`} style={style} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
    {kind === 'diamond' && <><path d="m24 3 19 21-19 21L5 24Z"/><path d="M24 3v42M5 24h38" strokeWidth="1"/></>}
    {kind === 'citrus' && <><circle cx="24" cy="24" r="20"/><path d="M24 4v40M4 24h40M10 10l28 28M10 38l28-28" strokeWidth="1.2"/></>}
    {kind === 'midnight' && <><circle cx="24" cy="24" r="20"/><path d="M24 4a20 20 0 0 0 0 40Z" fill="currentColor" stroke="none"/><path d="M29 19h8m-4-4v8"/></>}
    {kind === 'wave' && <><path d="M3 24h4l4-13 6 26 6-33 6 40 6-28 4 8h6" strokeWidth="2" strokeLinejoin="round"/></>}
    {kind === 'star' && <path d="m24 2 4.7 14.3L42 9l-7.3 13.3L49 27l-14.3 4.7L42 45l-13.3-7.3L24 52l-4.7-14.3L6 45l7.3-13.3L-1 27l14.3-4.7L6 9l13.3 7.3Z" transform="translate(2 0) scale(.9)"/>}
    {kind === 'bolt' && <path d="m27 3-17 25h13l-2 17 17-26H25Z" strokeWidth="2" strokeLinejoin="round"/>}
    {kind === 'mountain' && <><path d="m3 40 14-27 8 15 7-20 13 32Z" strokeLinejoin="round"/><path d="m12 23 5 5 4-7m8-5 4 5 3-4"/></>}
    {kind === 'orbit' && <><circle cx="24" cy="24" r="10"/><ellipse cx="24" cy="24" rx="23" ry="8" transform="rotate(-30 24 24)"/><circle cx="40" cy="13" r="3" fill="currentColor" stroke="none"/></>}
  </svg>;
}
