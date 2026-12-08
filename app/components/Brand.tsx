export function SignalMark({ className = '', title }: { className?: string; title?: string }) {
  return <svg className={className} viewBox="0 0 300 300" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
    {title && <title>{title}</title>}
    <path d="m150 0 24 90 75-54-39 90 90 24-90 24 54 75-90-39-24 90-24-90-75 54 39-90L0 150l90-24-54-75 90 39Z" fill="currentColor"/>
  </svg>;
}

export default function Brand({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  return <span className={`show-brand ${compact ? 'show-brand-compact' : ''} ${className}`}>
    <SignalMark className="show-brand-symbol"/>
    <span className="show-brand-name">НОВОГОДНИЙ<span>БАТТЛ{compact ? ' / 27' : ' / 2027'}</span></span>
  </span>;
}

export function Ornament({ className = '', label = '2027', variant = 'red' }: { className?: string; label?: string; variant?: 'red' | 'silver' | 'gold' }) {
  return <div className={`festive-ornament ornament-${variant} ${className}`} aria-hidden="true"><i className="ornament-loop"/><i className="ornament-cap"/><span>{label}</span></div>;
}

export function Confetti({ className = '', count = 36 }: { className?: string; count?: number }) {
  return <div className={`festive-confetti ${className}`} aria-hidden="true">{Array.from({ length: Math.min(count, 52) }, (_, index) => <i key={index} style={{ left: `${(index * 37 + 9) % 100}%`, top: `${(index * 19 + 7) % 88}%`, '--twist': `${index * 37}deg`, '--delay': `${(index % 8) * 55}ms`, '--piece-color': ['#f14531', '#f3b742', '#adc9b5', '#f4ebcb'][index % 4] } as import('react').CSSProperties}/>)}</div>;
}

export function Trophy({ className = '' }: { className?: string }) {
  return <svg className={`festive-trophy ${className}`} viewBox="0 0 220 260" aria-hidden="true"><defs><linearGradient id="festive-trophy-metal" x1="0" x2="1"><stop offset="0" stopColor="#97703d"/><stop offset=".2" stopColor="#f4d392"/><stop offset=".43" stopColor="#a87938"/><stop offset=".62" stopColor="#fff0c3"/><stop offset="1" stopColor="#b38846"/></linearGradient></defs><path d="M42 25H13v36c0 34 31 52 54 52m111-88h29v36c0 34-31 52-54 52" fill="none" stroke="#d5b373" strokeWidth="12"/><path d="M42 12h136l-13 108-39 35H94l-39-35Z" fill="url(#festive-trophy-metal)" stroke="#b58e50" strokeWidth="1.5"/><path d="m96 154-8 59h44l-8-59Z" fill="url(#festive-trophy-metal)"/><path d="M66 211h88l20 31H46Z" fill="url(#festive-trophy-metal)" stroke="#b58e50"/><path d="m110 41 7 22 22 7-22 7-7 22-7-22-22-7 22-7Z" fill="#073f37"/><path d="M42 12h136" stroke="#fff0c3" strokeWidth="3"/><path d="M60 28 68 104" stroke="#fff7d7" strokeWidth="3" opacity=".55"/></svg>;
}
