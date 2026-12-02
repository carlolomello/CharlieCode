import { useId } from 'react'

/**
 * Charlie, disegnato.
 *
 * Era una griglia 32×32 di `<rect>`: a ogni dimensione sembrava un pupazzo di
 * pixel. Ora è un personaggio a curve, con un gradiente morbido sulla maglia,
 * occhiali tondi e un respiro lento. Le espressioni sono nella faccia (occhi e
 * sopracciglia), non nella posizione di un pixel, e ogni variante riusa lo
 * stesso disegno.
 *
 * - `Mascot` sta in piedi e respira
 * - `MascotDesk` scrive al portatile quando l'agente lavora
 * - `MascotTeam` supervisiona i subagenti, ognuno al suo computer
 *
 * La mascotte è decorativa: `aria-hidden`, non intercetta click e non sposta il
 * contenuto quando si muove.
 */
export type MascotMood = 'idle' | 'thinking' | 'happy' | 'worried'

interface GradientIds {
  skin: string
  hair: string
  shirt: string
  lens: string
  screen: string
  desk: string
}

function useGradientIds(prefix: string): GradientIds {
  // `useId` contains colons, which are not valid in an SVG id reference.
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  return {
    skin: `${prefix}-skin-${uid}`,
    hair: `${prefix}-hair-${uid}`,
    shirt: `${prefix}-shirt-${uid}`,
    lens: `${prefix}-lens-${uid}`,
    screen: `${prefix}-screen-${uid}`,
    desk: `${prefix}-desk-${uid}`
  }
}

function Defs({ ids }: { ids: GradientIds }): React.JSX.Element {
  return (
    <defs>
      <linearGradient id={ids.skin} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#ffe3cc" />
        <stop offset="100%" stopColor="#efbd9b" />
      </linearGradient>
      <linearGradient id={ids.hair} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#4b3a32" />
        <stop offset="100%" stopColor="#2b201c" />
      </linearGradient>
      <linearGradient id={ids.shirt} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#9ab4ff" />
        <stop offset="52%" stopColor="#6f92ff" />
        <stop offset="100%" stopColor="#a78bfa" />
      </linearGradient>
      <linearGradient id={ids.lens} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#eef6ff" stopOpacity="0.95" />
        <stop offset="100%" stopColor="#b7d2ff" stopOpacity="0.62" />
      </linearGradient>
      <linearGradient id={ids.screen} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#122738" />
        <stop offset="100%" stopColor="#0c1622" />
      </linearGradient>
      <linearGradient id={ids.desk} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#4a3a2e" />
        <stop offset="100%" stopColor="#33261d" />
      </linearGradient>
    </defs>
  )
}

/** Faccia di Charlie, disegnata attorno all'origine: si riusa a ogni scala. */
function Head({
  mood,
  ids,
  still
}: {
  mood: MascotMood
  ids: GradientIds
  still?: boolean
}): React.JSX.Element {
  return (
    <g>
      <ellipse cx={-15} cy={2} rx={2.7} ry={3.1} fill={`url(#${ids.skin})`} />
      <ellipse cx={15} cy={2} rx={2.7} ry={3.1} fill={`url(#${ids.skin})`} />
      <ellipse cx={0} cy={0} rx={15} ry={14.6} fill={`url(#${ids.skin})`} />

      {/* capelli: calotta + ciuffo che cade sulla fronte */}
      <path
        d="M-15 -2.5 Q-14.5 -16.5 0 -16.5 Q14.5 -16.5 15 -2.5 Q8.5 -11 0 -11 Q-8.5 -11 -15 -2.5 Z"
        fill={`url(#${ids.hair})`}
      />
      <path
        d="M-11 -5.5 Q-7 2 -2 -6 Q2.5 2 7 -6 Q10 -1 12 -4"
        stroke={`url(#${ids.hair})`}
        strokeWidth={4.2}
        strokeLinecap="round"
        fill="none"
      />

      {/* occhiali tondi, con un riflesso che scorre */}
      <g className={still ? undefined : 'mc-shine'}>
        <rect
          x={-13}
          y={-7.5}
          width={11}
          height={9}
          rx={4.2}
          fill={`url(#${ids.lens})`}
          stroke="#1b2534"
          strokeWidth={2.1}
        />
        <rect
          x={2}
          y={-7.5}
          width={11}
          height={9}
          rx={4.2}
          fill={`url(#${ids.lens})`}
          stroke="#1b2534"
          strokeWidth={2.1}
        />
      </g>
      <path d="M-2 -3.6 H2" stroke="#1b2534" strokeWidth={2.1} strokeLinecap="round" />
      <path d="M-13 -4.2 L-15.6 -4.8 M13 -4.2 L15.6 -4.8" stroke="#1b2534" strokeWidth={2} strokeLinecap="round" />

      {mood === 'happy' ? (
        <g stroke="#1b2534" strokeWidth={2} strokeLinecap="round" fill="none">
          <path d="M-10.5 -3.4 Q-7.5 -6.6 -4.5 -3.4" />
          <path d="M4.5 -3.4 Q7.5 -6.6 10.5 -3.4" />
        </g>
      ) : (
        <g className={still ? undefined : 'mc-eyes'}>
          <ellipse cx={-7.5} cy={-3.2} rx={1.9} ry={2.3} fill="#16202c" />
          <ellipse cx={7.5} cy={-3.2} rx={1.9} ry={2.3} fill="#16202c" />
          <circle cx={-8.1} cy={-4} r={0.75} fill="#fff" opacity={0.92} />
          <circle cx={6.9} cy={-4} r={0.75} fill="#fff" opacity={0.92} />
        </g>
      )}

      {/* sopracciglia: è qui che si legge l'umore */}
      {mood === 'worried' ? (
        <g stroke="#3a2b24" strokeWidth={1.7} strokeLinecap="round">
          <path d="M-11 -11.5 L-5 -9.6" />
          <path d="M11 -11.5 L5 -9.6" />
        </g>
      ) : mood === 'thinking' ? (
        <g stroke="#3a2b24" strokeWidth={1.7} strokeLinecap="round">
          <path d="M-11 -10.4 Q-8 -11.8 -5 -10.4" />
          <path d="M5 -11.6 Q8 -12.6 11 -10.6" />
        </g>
      ) : (
        <g stroke="#3a2b24" strokeWidth={1.7} strokeLinecap="round">
          <path d="M-11 -10.6 Q-8 -12 -5 -10.6" />
          <path d="M5 -10.6 Q8 -12 11 -10.6" />
        </g>
      )}

      <ellipse cx={-10.5} cy={4} rx={2.5} ry={1.6} fill="#ff9d9d" opacity={0.42} />
      <ellipse cx={10.5} cy={4} rx={2.5} ry={1.6} fill="#ff9d9d" opacity={0.42} />

      {mood === 'happy' ? (
        <path d="M-4 6 Q0 10.6 4 6" stroke="#7a3f3a" strokeWidth={1.8} strokeLinecap="round" fill="none" />
      ) : mood === 'worried' ? (
        <path d="M-3 8 Q0 5.8 3 8" stroke="#7a3f3a" strokeWidth={1.8} strokeLinecap="round" fill="none" />
      ) : mood === 'thinking' ? (
        <path d="M-1.6 7 H2.4" stroke="#7a3f3a" strokeWidth={1.8} strokeLinecap="round" />
      ) : (
        <path d="M-3 6.4 Q0 9 3 6.4" stroke="#7a3f3a" strokeWidth={1.8} strokeLinecap="round" fill="none" />
      )}
    </g>
  )
}

/** Corpo in piedi: felpa con gradiente, mani tonde, scarpe morbide. */
function StandingBody({ ids, still }: { ids: GradientIds; still?: boolean }): React.JSX.Element {
  return (
    <g className={still ? undefined : 'mc-breathe'}>
      <ellipse cx={0} cy={44} rx={19} ry={3.6} fill="#000" opacity={0.32} />
      <rect x={-9} y={22} width={7.5} height={20} rx={3.75} fill="#2a3244" />
      <rect x={1.5} y={22} width={7.5} height={20} rx={3.75} fill="#2a3244" />
      <ellipse cx={-5.2} cy={42} rx={6} ry={3.2} fill="#eef3fb" />
      <ellipse cx={5.2} cy={42} rx={6} ry={3.2} fill="#eef3fb" />

      <path
        d="M-14 0 Q-14 -5 -8 -6 L8 -6 Q14 -5 14 0 L15 19 Q15 25 9 25 L-9 25 Q-15 25 -15 19 Z"
        fill={`url(#${ids.shirt})`}
      />
      <path d="M-6 -6 Q0 -1.5 6 -6" stroke="#e9f0ff" strokeWidth={1.6} fill="none" opacity={0.75} />
      <path d="M0 -4 V3" stroke="#e9f0ff" strokeWidth={1.4} opacity={0.55} />
      <path d="M-9 14 Q0 19 9 14" stroke="#ffffff" strokeWidth={1.3} opacity={0.25} fill="none" />

      <path
        d="M-14 0 Q-19 5 -18 15"
        stroke={`url(#${ids.shirt})`}
        strokeWidth={7}
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M14 0 Q19 5 18 15"
        stroke={`url(#${ids.shirt})`}
        strokeWidth={7}
        strokeLinecap="round"
        fill="none"
      />
      <circle cx={-18} cy={16} r={3.2} fill={`url(#${ids.skin})`} />
      <circle cx={18} cy={16} r={3.2} fill={`url(#${ids.skin})`} />
    </g>
  )
}

export interface MascotProps {
  size?: number
  mood?: MascotMood
  className?: string
  /** Ferma respiro e battito di ciglia (avatar statico). */
  still?: boolean
}

export function Mascot({ size = 120, mood = 'idle', className, still }: MascotProps): React.JSX.Element {
  const ids = useGradientIds('m')
  return (
    <span className={`mascot ${className ?? ''}`} aria-hidden="true">
      <svg width={size} height={size} viewBox="0 0 80 92" fill="none">
        <Defs ids={ids} />
        <g transform="translate(40 20)">
          <Head mood={mood} ids={ids} {...(still ? { still } : {})} />
        </g>
        <g transform="translate(40 44)">
          <StandingBody ids={ids} {...(still ? { still } : {})} />
        </g>
        {mood === 'thinking' && !still && (
          <g fill="#b9c9ff" opacity={0.85}>
            <circle className="mc-bubble" cx={62} cy={18} r={2.4} />
            <circle className="mc-bubble" cx={66} cy={12} r={1.8} />
            <circle className="mc-bubble" cx={69} cy={7} r={1.3} />
          </g>
        )}
      </svg>
    </span>
  )
}

export interface MascotDeskProps {
  width?: number
  mood?: MascotMood
  className?: string
}

export function MascotDesk({ width = 118, mood = 'thinking', className }: MascotDeskProps): React.JSX.Element {
  const ids = useGradientIds('d')
  return (
    <span className={`desk ${className ?? ''}`} aria-hidden="true">
      <svg width={width} height={Math.round((width * 104) / 132)} viewBox="0 0 132 104" fill="none">
        <Defs ids={ids} />
        <g transform="translate(60 34) scale(0.92)">
          <Head mood={mood} ids={ids} />
        </g>
        <path
          d="M44 40 Q44 34 51 33 L69 33 Q76 34 76 40 L77 62 L43 62 Z"
          fill={`url(#${ids.shirt})`}
        />
        <g className="mc-typing">
          <path d="M47 50 Q42 55 43 61" stroke={`url(#${ids.shirt})`} strokeWidth={6} strokeLinecap="round" fill="none" />
          <path d="M73 50 Q78 55 77 61" stroke={`url(#${ids.shirt})`} strokeWidth={6} strokeLinecap="round" fill="none" />
          <circle cx={43} cy={62} r={2.8} fill={`url(#${ids.skin})`} />
          <circle cx={77} cy={62} r={2.8} fill={`url(#${ids.skin})`} />
        </g>

        {/* portatile */}
        <rect x={46} y={44} width={26} height={17} rx={3} fill={`url(#${ids.screen})`} stroke="#243449" strokeWidth={1.4} />
        <rect x={49} y={47} width={11} height={1.6} rx={0.8} fill="#6ee7a8" opacity={0.9} />
        <rect x={49} y={50.5} width={17} height={1.6} rx={0.8} fill="#7c9cff" opacity={0.8} />
        <rect x={49} y={54} width={8} height={1.6} rx={0.8} fill="#a78bfa" opacity={0.8} />
        <path d="M40 66 H78 L75 71 H43 Z" fill="#2b3646" />

        {/* scrivania */}
        <rect x={16} y={71} width={100} height={7} rx={3.5} fill={`url(#${ids.desk})`} />
        <rect x={26} y={78} width={6} height={16} rx={3} fill="#2e231c" />
        <rect x={100} y={78} width={6} height={16} rx={3} fill="#2e231c" />

        {/* tazza con vapore */}
        <rect x={90} y={60} width={9} height={10} rx={2.4} fill="#f2f6ff" opacity={0.9} />
        <path d="M99 63 Q103 65 99 68" stroke="#f2f6ff" strokeWidth={1.6} fill="none" opacity={0.7} />
        <path className="mc-steam" d="M94 57 Q92 52 95 48" stroke="#cfe0ff" strokeWidth={1.5} fill="none" strokeLinecap="round" />
      </svg>
    </span>
  )
}

export interface MascotTeamProps {
  width?: number
  members: { id: string; label: string }[]
  className?: string
}

/**
 * Charlie in piedi con il suo team: un lavoratore per subagente, al massimo
 * quattro. Le pose si alternano per non sembrare un fotogramma congelato.
 */
export function MascotTeam({ width = 320, members, className }: MascotTeamProps): React.JSX.Element {
  const ids = useGradientIds('t')
  const workers = members.slice(0, 4)
  return (
    <span className={`team ${className ?? ''}`} aria-hidden="true">
      <svg
        width={width}
        height={Math.round((width * 128) / 360)}
        viewBox="0 0 360 128"
        fill="none"
        style={{ maxWidth: '100%', height: 'auto' }}
      >
        <Defs ids={ids} />
        <ellipse cx={180} cy={118} rx={150} ry={7} fill="#000" opacity={0.22} />

        <g transform="translate(44 20) scale(0.86)">
          <Head mood="happy" ids={ids} />
        </g>
        <g transform="translate(44 42) scale(0.86)">
          <path d="M-14 0 Q-14 -5 -8 -6 L8 -6 Q14 -5 14 0 L15 22 L-15 22 Z" fill={`url(#${ids.shirt})`} />
          <path d="M-14 1 Q-20 8 -19 18" stroke={`url(#${ids.shirt})`} strokeWidth={7} strokeLinecap="round" fill="none" />
          <path d="M14 1 Q22 4 26 10" stroke={`url(#${ids.shirt})`} strokeWidth={7} strokeLinecap="round" fill="none" />
          <circle cx={-19} cy={19} r={3.2} fill={`url(#${ids.skin})`} />
          <circle cx={27} cy={11} r={3.2} fill={`url(#${ids.skin})`} />
        </g>

        {/* frusta: è ciò che rende la scena una squadra al lavoro, non un poster */}
        <g className="mc-whip">
          <path
            d="M67 52 Q82 45 96 31"
            stroke="#8b6b4f"
            strokeWidth={2.4}
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M96 31 Q105 22 114 25"
            stroke="#e8c56a"
            strokeWidth={1.9}
            fill="none"
            strokeLinecap="round"
          />
          <path d="M114 25 L121 23" stroke="#f4e2a5" strokeWidth={1.4} strokeLinecap="round" />
          <circle cx={67} cy={52} r={2.3} fill="#5b4632" />
        </g>
        <g className="mc-lash">
          <path d="M118 18 L123 14" stroke="#f4e2a5" strokeWidth={1.2} strokeLinecap="round" />
          <path d="M124 24 L130 25" stroke="#f4e2a5" strokeWidth={1.2} strokeLinecap="round" />
        </g>
        {/* lavagna con il piano */}
        <rect x={64} y={58} width={38} height={27} rx={5} fill="#121a26" stroke="#2a3a4e" strokeWidth={1.5} />
        <rect x={70} y={64} width={20} height={2} rx={1} fill="#6ee7a8" opacity={0.85} />
        <rect x={70} y={69} width={26} height={2} rx={1} fill="#7c9cff" opacity={0.8} />
        <rect x={70} y={74} width={14} height={2} rx={1} fill="#a78bfa" opacity={0.8} />

        {workers.map((worker, index) => {
          const x = 132 + index * 56
          return (
            <g key={worker.id} transform={`translate(${x} 0)`}>
              <g className="mc-worker" style={{ animationDelay: `${index * 0.32}s` }}>
                <g transform="translate(0 44) scale(0.56)">
                  <Head mood={index % 2 === 0 ? 'happy' : 'idle'} ids={ids} />
                </g>
                {/* sudore: il worker spinge, la frusta non è decorativa */}
                <g className="mc-sweat" style={{ animationDelay: `${index * 0.4}s` }}>
                  <path
                    d="M11 48 Q13 51 11 52 Q9 51 11 48 Z"
                    fill="#9fd8ff"
                    opacity={0.9}
                  />
                </g>
                <path d="M-13 64 Q-13 58 -6 57 L6 57 Q13 58 13 64 L14 82 L-14 82 Z" fill={`url(#${ids.shirt})`} />
                <g className="mc-typing" style={{ animationDelay: `${index * 0.18}s` }}>
                  <path d="M-12 70 Q-18 74 -17 80" stroke={`url(#${ids.shirt})`} strokeWidth={5} strokeLinecap="round" fill="none" />
                  <path d="M12 70 Q18 74 17 80" stroke={`url(#${ids.shirt})`} strokeWidth={5} strokeLinecap="round" fill="none" />
                </g>
              </g>
              <rect x={-26} y={86} width={52} height={5} rx={2.5} fill={`url(#${ids.desk})`} />
              <rect x={-19} y={91} width={4} height={12} rx={2} fill="#2e231c" />
              <rect x={15} y={91} width={4} height={12} rx={2} fill="#2e231c" />
              <rect x={-9} y={76} width={18} height={8} rx={2} fill={`url(#${ids.screen})`} stroke="#243449" strokeWidth={1} />
            </g>
          )
        })}
      </svg>
    </span>
  )
}
