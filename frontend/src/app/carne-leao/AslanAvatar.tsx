// Rosto do Aslan (analista de IA do Carnê-Leão): um leão desenhado em SVG,
// com o mesmo selo de brilho da Serena para deixar claro que é IA.
export function AslanAvatar({ tamanho = 40, selo = true, className = "" }: { tamanho?: number; selo?: boolean; className?: string }) {
  return (
    <span className={`relative inline-block shrink-0 ${className}`} style={{ width: tamanho, height: tamanho }}>
      <svg viewBox="0 0 64 64" width={tamanho} height={tamanho} aria-label="Aslan" role="img" className="rounded-full">
        <defs>
          <radialGradient id="aslan-fundo" cx="35%" cy="30%" r="80%">
            <stop offset="0" stopColor="#fde68a" />
            <stop offset="1" stopColor="#b45309" />
          </radialGradient>
        </defs>
        <circle cx="32" cy="32" r="32" fill="url(#aslan-fundo)" />
        {/* juba */}
        <g fill="#92400e" opacity=".85">
          {Array.from({ length: 12 }, (_, i) => {
            const a = (i / 12) * Math.PI * 2;
            return <circle key={i} cx={32 + Math.cos(a) * 15} cy={34 + Math.sin(a) * 15} r="7.5" />;
          })}
        </g>
        {/* rosto */}
        <ellipse cx="32" cy="35" rx="13" ry="14" fill="#fcd34d" />
        <circle cx="26.5" cy="32" r="1.8" fill="#422006" />
        <circle cx="37.5" cy="32" r="1.8" fill="#422006" />
        <path d="M29 39.5 L35 39.5 L32 43 Z" fill="#7c2d12" />
        <path d="M32 43 C30 46 27.5 46 26.5 44.5 M32 43 C34 46 36.5 46 37.5 44.5" stroke="#7c2d12" strokeWidth="1.3" fill="none" strokeLinecap="round" />
      </svg>
      {selo && (
        <span
          className="absolute -right-0.5 -bottom-0.5 flex items-center justify-center rounded-full bg-white text-violet-600 shadow ring-1 ring-violet-200"
          style={{ width: Math.max(12, tamanho * 0.38), height: Math.max(12, tamanho * 0.38) }}
          title="Assistente de IA"
        >
          <svg viewBox="0 0 24 24" style={{ width: "68%", height: "68%" }} fill="currentColor" aria-hidden>
            <path d="M12 2.5l1.9 4.6 4.6 1.9-4.6 1.9L12 15.5l-1.9-4.6L5.5 9l4.6-1.9L12 2.5z" />
            <path d="M18.5 14l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1z" />
          </svg>
        </span>
      )}
    </span>
  );
}
