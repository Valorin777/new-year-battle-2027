export function SignalMark({ className = '', title }: { className?: string; title?: string }) {
  return <svg className={className} viewBox="0 0 300 300" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
    {title && <title>{title}</title>}
    <path d="M133 0h34l7 104 78-74 24 24-74 78 98 1v34l-104 7 74 78-24 24-78-74-1 98h-34l-7-104-78 74-24-24 74-78-98-1v-34l104-7-74-78 24-24 78 74Z" fill="currentColor"/>
  </svg>;
}

export default function Brand({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  return <span className={`show-brand ${compact ? 'show-brand-compact' : ''} ${className}`}>
    <SignalMark className="show-brand-symbol"/>
    <span className="show-brand-name">NEW YEAR<span>BATTLE{compact ? ' / 27' : ''}</span></span>
  </span>;
}
