/** Original decorative illustrations (inline SVG, brand navy + gold). Purely visual: aria-hidden. */

export function DiscoveryIllustration({ className }) {
  return (
    <svg viewBox="0 0 420 320" className={className} aria-hidden="true" fill="none">
      <defs>
        <linearGradient id="di-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1b3863" /><stop offset="1" stopColor="#102a4c" /></linearGradient>
        <linearGradient id="di-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#edc053" /><stop offset="1" stopColor="#c98a16" /></linearGradient>
      </defs>
      <rect x="10" y="20" width="400" height="280" rx="28" fill="url(#di-sky)" />
      <circle cx="350" cy="70" r="26" fill="#e0a526" opacity=".25" />
      {/* listing cards */}
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(${40 + i * 118} ${120 - (i === 1 ? 18 : 0)})`}>
          <rect width="104" height="132" rx="14" fill="#fff" opacity={i === 1 ? 1 : 0.92} />
          <rect x="10" y="10" width="84" height="52" rx="8" fill="#eef3fa" />
          <path d={`M24 52 l20-18 l14 12 l10-8 l16 14 Z`} fill="#adc4e4" />
          <rect x="10" y="72" width="60" height="7" rx="3.5" fill="#102a4c" />
          <rect x="10" y="86" width="44" height="6" rx="3" fill="#adc4e4" />
          <rect x="10" y="106" width="38" height="14" rx="7" fill={i === 1 ? 'url(#di-gold)' : '#d6e2f2'} />
        </g>
      ))}
      {/* magnifier */}
      <g transform="translate(250 58)">
        <circle cx="40" cy="40" r="34" fill="#fff" fillOpacity=".12" stroke="url(#di-gold)" strokeWidth="9" />
        <path d="M66 66 L98 98" stroke="url(#di-gold)" strokeWidth="13" strokeLinecap="round" />
        <path d="M26 44 l10 10 l20-22" stroke="#edc053" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      {/* calendar chip */}
      <g transform="translate(34 46)">
        <rect width="120" height="44" rx="12" fill="#fff" fillOpacity=".1" stroke="#fff" strokeOpacity=".25" />
        <rect x="12" y="11" width="22" height="22" rx="5" fill="url(#di-gold)" />
        <rect x="44" y="14" width="60" height="6" rx="3" fill="#fff" opacity=".8" />
        <rect x="44" y="25" width="40" height="5" rx="2.5" fill="#fff" opacity=".45" />
      </g>
    </svg>
  );
}

export function GavelBankIllustration({ className }) {
  return (
    <svg viewBox="0 0 360 260" className={className} aria-hidden="true" fill="none">
      <defs><linearGradient id="gb-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#edc053" /><stop offset="1" stopColor="#c98a16" /></linearGradient></defs>
      <ellipse cx="180" cy="232" rx="150" ry="14" fill="#102a4c" opacity=".08" />
      {/* bank building */}
      <g transform="translate(40 40)">
        <path d="M0 52 L95 6 L190 52 Z" fill="#102a4c" />
        <rect x="8" y="52" width="174" height="10" fill="#1b3863" />
        {[0, 1, 2, 3].map((i) => <rect key={i} x={22 + i * 42} y="66" width="16" height="96" rx="3" fill="#d6e2f2" />)}
        <rect x="0" y="162" width="190" height="14" rx="3" fill="#1b3863" />
        <circle cx="95" cy="34" r="8" fill="url(#gb-gold)" />
      </g>
      {/* gavel */}
      <g transform="translate(230 70) rotate(-30)">
        <rect x="-4" y="40" width="14" height="110" rx="7" fill="#864e12" />
        <rect x="-36" y="10" width="78" height="38" rx="10" fill="url(#gb-gold)" />
        <rect x="-42" y="16" width="10" height="26" rx="4" fill="#a96a11" />
        <rect x="38" y="16" width="10" height="26" rx="4" fill="#a96a11" />
      </g>
      <rect x="236" y="196" width="88" height="18" rx="6" fill="#102a4c" />
    </svg>
  );
}
