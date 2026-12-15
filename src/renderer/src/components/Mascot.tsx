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
 * - `MascotTeam` supervisiona i subagenti, ognuno al suo PC con monitor
 *
 * La mascotte è decorativa: `aria-hidden`, non intercetta click e non sposta il
 * contenuto quando si muove.
 */
export type MascotMood = 'idle' | 'thinking' | 'happy' | 'worried'

interface GradientIds {
  skin: string
  skin2: string
  skin3: string
  skin4: string
  skin5: string
  hair: string
  hair2: string
  hair3: string
  shirt: string
  shirt2: string
  shirt3: string
  shirt4: string
  lens: string
  screen: string
  desk: string
}

/** Capelli: la forma cambia con la persona, non solo il colore. */
export type WorkerHair = 'short' | 'buzz' | 'curly' | 'bun' | 'straight'

/** Segni e copricapi: ognuno aggiunge un dettaglio riconoscibile, mai una caricatura. */
export type WorkerAccessory = 'none' | 'bindi' | 'turban' | 'conical' | 'wrap'

function useGradientIds(prefix: string): GradientIds {
  // `useId` contains colons, which are not valid in an SVG id reference.
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  return {
    skin: `${prefix}-skin-${uid}`,
    skin2: `${prefix}-skin2-${uid}`,
    skin3: `${prefix}-skin3-${uid}`,
    skin4: `${prefix}-skin4-${uid}`,
    skin5: `${prefix}-skin5-${uid}`,
    hair: `${prefix}-hair-${uid}`,
    hair2: `${prefix}-hair2-${uid}`,
    hair3: `${prefix}-hair3-${uid}`,
    shirt: `${prefix}-shirt-${uid}`,
    shirt2: `${prefix}-shirt2-${uid}`,
    shirt3: `${prefix}-shirt3-${uid}`,
    shirt4: `${prefix}-shirt4-${uid}`,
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
      <linearGradient id={ids.skin2} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#f4d8b8" />
        <stop offset="100%" stopColor="#d5a878" />
      </linearGradient>
      <linearGradient id={ids.skin3} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#e3b98f" />
        <stop offset="100%" stopColor="#bd8757" />
      </linearGradient>
      <linearGradient id={ids.skin4} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#9a6541" />
        <stop offset="100%" stopColor="#5d3823" />
      </linearGradient>
      <linearGradient id={ids.skin5} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#d7dee5" />
        <stop offset="100%" stopColor="#98a3ad" />
      </linearGradient>
      <linearGradient id={ids.hair2} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#1b1611" />
        <stop offset="100%" stopColor="#050403" />
      </linearGradient>
      <linearGradient id={ids.hair3} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#7a5334" />
        <stop offset="100%" stopColor="#4a2f1d" />
      </linearGradient>
      <linearGradient id={ids.shirt2} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#8fe6cf" />
        <stop offset="100%" stopColor="#3fae97" />
      </linearGradient>
      <linearGradient id={ids.shirt3} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#ffd79b" />
        <stop offset="100%" stopColor="#e09a4f" />
      </linearGradient>
      <linearGradient id={ids.shirt4} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#d9c2ff" />
        <stop offset="100%" stopColor="#9a7bff" />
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

/** Capelli, per forma: la stessa faccia cambia persona senza cambiare disegno. */
function Hair({ style, fill }: { style: WorkerHair; fill: string }): React.JSX.Element {
  if (style === 'buzz') {
    return (
      <path
        d="M-15 -3 Q-14.5 -15.5 0 -15.8 Q14.5 -15.5 15 -3 Q8 -9 0 -9 Q-8 -9 -15 -3 Z"
        fill={fill}
        opacity={0.93}
      />
    )
  }

  if (style === 'curly') {
    return (
      <g fill={fill}>
        <path d="M-14.5 -2 Q-15 -15 0 -15.5 Q15 -15 14.5 -2 Q7 -8 0 -8 Q-7 -8 -14.5 -2 Z" />
        <circle cx={-13} cy={-9.5} r={4.3} />
        <circle cx={-7} cy={-14} r={4.5} />
        <circle cx={0} cy={-15.6} r={4.7} />
        <circle cx={7} cy={-14} r={4.5} />
        <circle cx={13} cy={-9.5} r={4.3} />
      </g>
    )
  }

  if (style === 'bun') {
    return (
      <g fill={fill}>
        <circle cx={0} cy={-19.5} r={5.2} />
        <path d="M-15 -3 Q-14.5 -16.5 0 -16.5 Q14.5 -16.5 15 -3 Q8.5 -11 0 -11 Q-8.5 -11 -15 -3 Z" />
        <path
          d="M-8 -16.2 Q-4 -13.2 0 -16 Q4 -13.2 8 -16.2"
          stroke={fill}
          strokeWidth={1.6}
          fill="none"
          opacity={0.85}
        />
      </g>
    )
  }

  if (style === 'straight') {
    return (
      <g fill={fill}>
        <path d="M-15 -2 Q-15 -17 0 -17 Q15 -17 15 -2 L15.6 7 Q11 3 9.6 -3 Q4.5 -8 0 -8 Q-4.5 -8 -9.6 -3 Q-11 3 -15.6 7 Z" />
        <path d="M-6 -12 Q0 -9.5 6 -12" stroke={fill} strokeWidth={1.4} fill="none" opacity={0.45} />
      </g>
    )
  }

  // Riga al lato: il ciuffo scende verso destra da una scriminatura, senza
  // mai attraversare la faccia (un zigzag qui si legge come una lettera).
  return (
    <g fill={fill}>
      <path d="M-15 -2.5 Q-14.5 -16.8 0 -17 Q14.5 -16.8 15 -2.5 Q8.5 -11 0 -11 Q-8.5 -11 -15 -2.5 Z" />
      <path d="M-14.6 -7.8 Q-14.2 -14.4 -4.6 -14.6 Q3.8 -14.8 10.8 -10.6 Q12.9 -10.1 14.1 -8.4 Q8.4 -9.9 2.4 -9.4 Q-4 -9.2 -8.8 -7.8 Q-11.8 -6.8 -14.6 -7.8 Z" />
      <path
        d="M-5.2 -14.1 Q-7.6 -12 -9.4 -9.2"
        stroke={fill}
        strokeWidth={1.1}
        fill="none"
        opacity={0.55}
      />
      <path d="M-14.7 -8.2 L-15.2 -3.6" stroke={fill} strokeWidth={2.4} strokeLinecap="round" />
    </g>
  )
}

/** Il dettaglio che rende riconoscibile un worker, senza scherzarci sopra. */
function HeadAccessory({ kind }: { kind: WorkerAccessory }): React.JSX.Element | null {
  if (kind === 'bindi') {
    return (
      <g>
        <circle cx={0} cy={-8.4} r={1.7} fill="#d93a3a" />
        <circle cx={0} cy={-8.4} r={0.6} fill="#ffd2d2" opacity={0.85} />
      </g>
    )
  }

  if (kind === 'turban') {
    return (
      <g>
        <path
          d="M-16 -4 Q-16.5 -20 0 -20.5 Q16.5 -20 16 -4 Q8 -11 0 -11 Q-8 -11 -16 -4 Z"
          fill="#f0d59f"
        />
        <path d="M-16 -8 Q-8 -12 0 -8 Q8 -4 16 -8" stroke="#d8b271" strokeWidth={2.2} fill="none" strokeLinecap="round" />
        <path d="M-16 -4 Q-8 -8 0 -4 Q8 0 16 -4" stroke="#e6c98c" strokeWidth={1.4} fill="none" opacity={0.9} />
        <circle cx={0} cy={-13} r={2.4} fill="#fdf1c8" stroke="#c9a24a" strokeWidth={0.9} />
        <path d="M13 -7 Q20 -5 17 2" stroke="#f0d59f" strokeWidth={3.4} fill="none" strokeLinecap="round" />
      </g>
    )
  }

  if (kind === 'conical') {
    return (
      <g>
        <path d="M-19 -8 L0 -26 L19 -8 Z" fill="#e7cf95" />
        <path d="M0 -26 L0 -8" stroke="#c9ae6f" strokeWidth={1} opacity={0.5} />
        <ellipse cx={0} cy={-8} rx={20} ry={3.8} fill="#d6bb7f" />
        <ellipse cx={0} cy={-8.7} rx={13} ry={2} fill="#c2a568" opacity={0.6} />
      </g>
    )
  }

  if (kind === 'wrap') {
    return (
      <g>
        <path d="M-16 -3 Q-16 -19.5 0 -20 Q16 -19.5 16 -3 Q8 -10 0 -10 Q-8 -10 -16 -3 Z" fill="#5b3fa8" />
        <path d="M-15 -8 Q0 -15 15 -8" stroke="#8f74e6" strokeWidth={1.5} fill="none" opacity={0.75} />
        <path d="M14 -5 Q22 -3 19 5" stroke="#5b3fa8" strokeWidth={3.2} fill="none" strokeLinecap="round" />
      </g>
    )
  }

  return null
}

/** Faccia di Charlie, disegnata attorno all'origine: si riusa a ogni scala. */
function Head({
  mood,
  ids,
  still,
  skin = `url(#${ids.skin})`,
  hair = `url(#${ids.hair})`,
  hairStyle = 'short',
  accessory = 'none'
}: {
  mood: MascotMood
  ids: GradientIds
  still?: boolean
  /** Gradiente della pelle: la stessa faccia veste ogni carnagione. */
  skin?: string
  hair?: string
  hairStyle?: WorkerHair
  accessory?: WorkerAccessory
}): React.JSX.Element {
  return (
    <g>
      <ellipse cx={-15} cy={2} rx={2.7} ry={3.1} fill={skin} />
      <ellipse cx={15} cy={2} rx={2.7} ry={3.1} fill={skin} />
      <ellipse cx={0} cy={0} rx={15} ry={14.6} fill={skin} />

      <Hair style={hairStyle} fill={hair} />
      <HeadAccessory kind={accessory} />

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

      {/* occhiali da nerd: lenti rettangolari, montatura sottile, occhi
          visibili dietro il vetro (disegnati prima, non sopra) */}
      <g>
        <rect
          x={-13}
          y={-7.8}
          width={11.4}
          height={8.6}
          rx={2.2}
          fill={`url(#${ids.lens})`}
          fillOpacity={0.34}
          stroke="#233043"
          strokeWidth={1.5}
        />
        <rect
          x={1.6}
          y={-7.8}
          width={11.4}
          height={8.6}
          rx={2.2}
          fill={`url(#${ids.lens})`}
          fillOpacity={0.34}
          stroke="#233043"
          strokeWidth={1.5}
        />
        <path d="M-1.6 -3.9 H1.6" stroke="#233043" strokeWidth={1.5} strokeLinecap="round" />
        <path
          d="M-13 -4.5 L-15.3 -5.1 M13 -4.5 L15.3 -5.1"
          stroke="#233043"
          strokeWidth={1.4}
          strokeLinecap="round"
        />
        <g className={still ? undefined : 'mc-shine'}>
          <path d="M-11.3 -6.3 L-8.7 -1.9" stroke="#fff" strokeWidth={1.3} strokeLinecap="round" opacity={0.5} />
          <path d="M3.3 -6.3 L5.9 -1.9" stroke="#fff" strokeWidth={1.3} strokeLinecap="round" opacity={0.5} />
        </g>
      </g>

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

export type MascotLook = {
  species?: 'human' | 'alien'
  skin: 'skin' | 'skin2' | 'skin3' | 'skin4' | 'skin5'
  hair: 'hair' | 'hair2' | 'hair3'
  shirt: 'shirt' | 'shirt2' | 'shirt3' | 'shirt4'
  hairStyle: WorkerHair
  accessory: WorkerAccessory
  chain?: boolean
}

/** I look predefiniti, riusati dal wizard come punto di partenza. */
export const TEAM_LOOKS: MascotLook[] = [
  { skin: 'skin', hair: 'hair', shirt: 'shirt', hairStyle: 'short', accessory: 'none' },
  { skin: 'skin4', hair: 'hair2', shirt: 'shirt2', hairStyle: 'curly', accessory: 'wrap', chain: true },
  { skin: 'skin3', hair: 'hair2', shirt: 'shirt3', hairStyle: 'bun', accessory: 'bindi' },
  { skin: 'skin2', hair: 'hair2', shirt: 'shirt4', hairStyle: 'straight', accessory: 'conical' },
  { species: 'alien', skin: 'skin5', hair: 'hair2', shirt: 'shirt4', hairStyle: 'buzz', accessory: 'none' },
  { skin: 'skin3', hair: 'hair3', shirt: 'shirt', hairStyle: 'buzz', accessory: 'turban' }
]

/** Completa una mascotte parziale del config con i default: il disegno non ha buchi. */
export function resolveLook(look?: Partial<MascotLook>, fallbackIndex = 0): MascotLook {
  const base = WORKER_LOOKS[fallbackIndex % WORKER_LOOKS.length] ?? WORKER_LOOKS[0]!
  if (!look) return base
  return {
    ...base,
    ...(look.species ? { species: look.species } : {}),
    ...(look.skin ? { skin: look.skin } : {}),
    ...(look.hair ? { hair: look.hair } : {}),
    ...(look.shirt ? { shirt: look.shirt } : {}),
    ...(look.hairStyle ? { hairStyle: look.hairStyle } : {}),
    ...(look.accessory ? { accessory: look.accessory } : {})
  }
}

/**
 * Sei volti, sei carnagioni, sei dettagli: un team, non sei copie dello stesso
 * omino. Ogni look è una persona (o un collega arrivato da un altro pianeta),
 * non un ritratto etnico: nessuna etnia ha un solo aspetto.
 */
const WORKER_LOOKS: MascotLook[] = TEAM_LOOKS

/** Il collega grigio: testa larga, occhi a mandorla, nessun capello. */
function AlienHead({ skin, mood }: { skin: string; mood: MascotMood }): React.JSX.Element {
  return (
    <g>
      <ellipse cx={0} cy={0} rx={16.5} ry={15.5} fill={skin} />
      <path d="M-14 -1 Q-8 -9 -2 -3.4 Q-7 2.4 -14 -1 Z" fill="#0a0d12" />
      <path d="M14 -1 Q8 -9 2 -3.4 Q7 2.4 14 -1 Z" fill="#0a0d12" />
      <circle cx={-8.6} cy={-4.2} r={1.1} fill="#e4ecff" opacity={0.85} />
      <circle cx={8.6} cy={-4.2} r={1.1} fill="#e4ecff" opacity={0.85} />
      <circle cx={-2.2} cy={5} r={0.5} fill="#6b7681" />
      <circle cx={2.2} cy={5} r={0.5} fill="#6b7681" />
      {mood === 'happy' ? (
        <path d="M-3.6 8 Q0 10.6 3.6 8" stroke="#3c4854" strokeWidth={1.6} strokeLinecap="round" fill="none" />
      ) : (
        <path d="M-3 8.2 Q0 9.2 3 8.2" stroke="#3c4854" strokeWidth={1.6} strokeLinecap="round" fill="none" />
      )}
    </g>
  )
}

/**
 * La postazione di un worker: monitor sulla scrivania e torretta sotto.
 *
 * Il monitor sta a destra della tastiera, dietro l'avambraccio: al centro
 * coprirebbe la faccia o la mano che scrive, e senza schermo un worker davanti
 * a una tastiera sembra un tavolo con sopra una testa. Sta nel gruppo disegnato
 * prima della persona, così il braccio gli passa davanti invece di tagliarlo.
 */
function Workstation({ ids, index }: { ids: GradientIds; index: number }): React.JSX.Element {
  return (
    <g>
      {/* schermo orizzontale: uno verticale, a questa scala, si legge come un
          telefono appoggiato al tavolo */}
      <rect
        x={18}
        y={65}
        width={19}
        height={13}
        rx={2}
        fill={`url(#${ids.screen})`}
        stroke="#243449"
        strokeWidth={1.2}
      />
      {/* le righe si accendono a turno: è ciò che rende la scena viva come una gif */}
      <g className="mc-screen" style={{ animationDelay: `${index * 0.26}s` }}>
        <rect x={21} y={68} width={7} height={1.4} rx={0.7} fill="#6ee7a8" opacity={0.9} />
        <rect x={21} y={71} width={12} height={1.4} rx={0.7} fill="#7c9cff" opacity={0.85} />
        <rect x={21} y={74} width={6} height={1.4} rx={0.7} fill="#a78bfa" opacity={0.85} />
      </g>
      {/* collo e base: il monitor poggia sul piano, non galleggia */}
      <rect x={25} y={78} width={5} height={6} fill="#2b3646" />
      <rect x={20} y={84} width={15} height={4} rx={1.6} fill="#2b3646" />
    </g>
  )
}

/** Torretta sotto la scrivania: chiude il "proprio PC" senza rubare spazio al tavolo. */
function PcTower(): React.JSX.Element {
  return (
    <g>
      <rect x={2} y={92} width={11} height={14} rx={2} fill="#1a2432" stroke="#2a3a4e" strokeWidth={1} />
      <path d="M4.5 95.5 H10.5 M4.5 98 H10.5" stroke="#31435a" strokeWidth={1} strokeLinecap="round" />
      <circle className="mc-led" cx={9.5} cy={102} r={0.9} fill="#6ee7a8" />
    </g>
  )
}

/**
 * Un worker seduto: spalle, braccia in due segmenti, mani sulla scrivania e
 * schienale dietro. Prima era un busto rettangolare con due aste: la sagoma
 * non si leggeva e i worker sembravano ritagli appoggiati al tavolo.
 */
function Worker({
  ids,
  look,
  index
}: {
  ids: GradientIds
  look: MascotLook
  index: number
}): React.JSX.Element {
  const skin = `url(#${ids[look.skin]})`
  const shirt = `url(#${ids[look.shirt]})`
  const mood: MascotMood = index % 3 === 0 ? 'happy' : index % 3 === 1 ? 'idle' : 'thinking'

  return (
    <g>
      {/* schienale: dà spessore alla figura invece di un busto sospeso */}
      <rect x={-17} y={62} width={34} height={28} rx={11} fill="#151d29" stroke="#24303f" strokeWidth={1} />
      {/* collo */}
      <rect x={-3.5} y={46} width={7} height={11} rx={3} fill={skin} />
      {/* busto: spalle più larghe della vita, altrimenti è un sacco */}
      <path d="M-12 57 Q-12 50 -5 49 L5 49 Q12 50 12 57 L10 89 L-10 89 Z" fill={shirt} />
      <path d="M-5 49 Q0 55 5 49" stroke="#eaf1ff" strokeWidth={1.5} fill="none" opacity={0.6} />
      <path d="M-7 68 Q0 72 7 68" stroke="#ffffff" strokeWidth={1.2} opacity={0.16} fill="none" />
      {look.chain ? (
        <g>
          <path d="M-6 52 Q0 60 6 52" stroke="#f2c94c" strokeWidth={1.5} fill="none" />
          <circle cx={0} cy={60} r={2.1} fill="#f2c94c" stroke="#b98f22" strokeWidth={0.6} />
        </g>
      ) : null}

      {/* braccia: spalla → gomito → mano, così la posa si legge */}
      <path d="M-12 58 Q-17.5 67 -15.5 76" stroke="#0d1420" strokeOpacity={0.28} strokeWidth={7.4} strokeLinecap="round" fill="none" />
      <path d="M12 58 Q17.5 67 15.5 76" stroke="#0d1420" strokeOpacity={0.28} strokeWidth={7.4} strokeLinecap="round" fill="none" />
      <path d="M-12 58 Q-17.5 67 -15.5 76" stroke={shirt} strokeWidth={6} strokeLinecap="round" fill="none" />
      <path d="M12 58 Q17.5 67 15.5 76" stroke={shirt} strokeWidth={6} strokeLinecap="round" fill="none" />
      <path d="M15.5 76 Q16 82 12.5 85" stroke={skin} strokeWidth={4.4} strokeLinecap="round" fill="none" />
      <g className="mc-typing" style={{ animationDelay: `${index * 0.18}s` }}>
        <path d="M-15.5 76 Q-16 82 -12.5 85" stroke={skin} strokeWidth={4.4} strokeLinecap="round" fill="none" />
        <circle cx={-12.5} cy={86} r={2.9} fill={skin} />
      </g>

      {/* tastiera sulla scrivania: dice "sta lavorando" senza coprire il busto */}
      <rect x={-9} y={84.6} width={18} height={4.4} rx={2} fill="#1b2634" stroke="#2a3a4e" strokeWidth={0.8} />
      <path d="M-6 86.6 H6" stroke="#3d5470" strokeWidth={0.9} strokeDasharray="1.6 1.4" />
      <circle cx={12.5} cy={86} r={2.9} fill={skin} />

      {look.species === 'alien' ? (
        <g transform="translate(0 39) scale(0.8)">
          <AlienHead skin={skin} mood={mood} />
        </g>
      ) : (
        <g transform="translate(0 40) scale(0.82)">
          <Head
            mood={mood}
            ids={ids}
            skin={skin}
            hair={`url(#${ids[look.hair]})`}
            hairStyle={look.hairStyle}
            accessory={look.accessory}
          />
        </g>
      )}

      {/* sudore: si spinge, la frusta non è decorativa */}
      <g className="mc-sweat" style={{ animationDelay: `${index * 0.4}s` }}>
        <path d="M11.5 33 Q13.3 36.2 11.5 37.2 Q9.7 36.2 11.5 33 Z" fill="#9fd8ff" opacity={0.9} />
      </g>
    </g>
  )
}

export interface MascotTeamProps {
  width?: number
  members: { id: string; label: string; look?: MascotLook }[]
  className?: string
}

/**
 * Un ritratto singolo per il wizard: testa, spalle e maglia, con lo stesso
 * disegno dei worker. Serve a vedere subito che persona sta nascendo mentre si
 * scelgono carnagione, capelli, accessorio e maglia.
 */
export function MascotAvatar({
  look,
  size = 96,
  mood = 'happy',
  className
}: {
  look: MascotLook
  size?: number
  mood?: MascotMood
  className?: string
}): React.JSX.Element {
  const ids = useGradientIds('av')
  const skin = `url(#${ids[look.skin]})`
  const shirt = `url(#${ids[look.shirt]})`
  return (
    <span className={`mascot-avatar ${className ?? ''}`} aria-hidden="true">
      <svg
        width={size}
        height={Math.round(size * 1.08)}
        viewBox="-26 -26 52 56"
        fill="none"
        style={{ maxWidth: '100%', height: 'auto' }}
      >
        <Defs ids={ids} />
        <ellipse cx={0} cy={27.5} rx={19} ry={2.8} fill="#000" opacity={0.28} />
        {/* spalle e maglia, con il colletto chiaro come nei worker */}
        <path d="M-13 26 Q-13 15 -6 13 L6 13 Q13 15 13 26 Z" fill={shirt} />
        <path d="M-4.5 13 Q0 17.5 4.5 13" stroke="#eaf1ff" strokeWidth={1.5} fill="none" opacity={0.6} />
        <path d="M-7 20 Q0 23 7 20" stroke="#ffffff" strokeWidth={1.2} opacity={0.16} fill="none" />
        {look.chain ? (
          <g>
            <path d="M-6 15 Q0 22 6 15" stroke="#f2c94c" strokeWidth={1.5} fill="none" />
            <circle cx={0} cy={22} r={2} fill="#f2c94c" stroke="#b98f22" strokeWidth={0.6} />
          </g>
        ) : null}
        {look.species === 'alien' ? (
          <g transform="translate(0 -2) scale(1.02)">
            <AlienHead skin={skin} mood={mood} />
          </g>
        ) : (
          <g transform="translate(0 -2) scale(0.95)">
            <Head
              mood={mood}
              ids={ids}
              skin={skin}
              hair={`url(#${ids[look.hair]})`}
              hairStyle={look.hairStyle}
              accessory={look.accessory}
            />
          </g>
        )}
      </svg>
    </span>
  )
}

/**
 * Charlie in piedi con il suo team: un lavoratore per subagente, al massimo
 * sei. Ogni worker ha una carnagione, un taglio e un dettaglio diversi (e ogni
tanto un collega grigio). Le pose si alternano per non sembrare un fotogramma
 * congelato.
 */
export function MascotTeam({ width = 320, members, className }: MascotTeamProps): React.JSX.Element {
  const ids = useGradientIds('t')
  const workers = members.slice(0, WORKER_LOOKS.length)
  return (
    <span className={`team ${className ?? ''}`} aria-hidden="true">
      <svg
        width={width}
        height={Math.round((width * 132) / 470)}
        viewBox="0 0 470 132"
        fill="none"
        style={{ maxWidth: '100%', height: 'auto' }}
      >
        <Defs ids={ids} />
        <ellipse cx={235} cy={122} rx={212} ry={6.5} fill="#000" opacity={0.22} />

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

        {/* frusta: manico corto in cuoio, corda lunga che si allunga e si
            schiocca sopra il team. La frusta parte dalla mano destra di Charlie */}
        <g className="mc-whip">
          <g className="mc-crack">
            {/* corda: una sbandierata lunga e tesa, più spessa vicino al manico */}
            <path
              d="M81 45 C85 31 95 17 114 14 C132 11 148 16 154 28 C156 31 157 33 158.4 35"
              stroke="#a98454"
              strokeWidth={2.4}
              strokeLinecap="round"
              fill="none"
            />
            <path
              d="M81 45 C85 31 95 17 114 14 C132 11 148 16 154 28 C156 31 157 33 158.4 35"
              stroke="#d3ac74"
              strokeWidth={1.1}
              strokeLinecap="round"
              fill="none"
              opacity={0.85}
            />
            {/* treccia: piccoli tratti chiari lungo la corda */}
            <path
              d="M87 33 L89 34.4 M93 24.4 L95.4 25.4 M101 18.6 L103 19.6 M110 15.6 L111.6 16.8 M120 13.4 L121.4 14.8 M130 13.8 L131 15.2 M140 16.4 L140.6 18 M148 22 L148 23.8 M153.4 29.4 L152.6 31"
              stroke="#6f5231"
              strokeWidth={0.7}
              strokeLinecap="round"
              opacity={0.75}
            />
            {/* punta: si assottiglia e schiocca */}
            <path
              d="M154 28 C156 31 157 33 158.8 35.6"
              stroke="#3d2c1a"
              strokeWidth={0.9}
              strokeLinecap="round"
              fill="none"
            />
          </g>
          {/* manico corto, avvolto in strisce di cuoio, con pomolo e ghiera */}
          <path d="M67.6 52.6 L80.6 45.4" stroke="#4a3320" strokeWidth={4.2} strokeLinecap="round" />
          <path
            d="M69 51.8 L69.9 53.6 M71.4 50.4 L72.3 52.2 M73.8 49 L74.7 50.8 M76.2 47.6 L77.1 49.4 M78.6 46.2 L79.5 48"
            stroke="#a37d4e"
            strokeWidth={0.9}
            strokeLinecap="round"
          />
          <circle cx={66.6} cy={53.2} r={2.4} fill="#2f2115" />
          <path d="M80.2 44.4 L81.8 45.4" stroke="#cdb389" strokeWidth={2.2} strokeLinecap="round" />
        </g>
        {/* lo schiocco: lampo di luce sulla punta, quando la corda si tende */}
        <g className="mc-lash">
          <path d="M161 32.6 L169.4 29" stroke="#f7e7ae" strokeWidth={1.2} strokeLinecap="round" />
          <path d="M162.4 36.6 L171.2 38.4" stroke="#f7e7ae" strokeWidth={1.2} strokeLinecap="round" />
          <path d="M160 40.4 L165.6 47.2" stroke="#f7e7ae" strokeWidth={1.1} strokeLinecap="round" />
          <circle cx={159.2} cy={35.8} r={1.1} fill="#fff2c4" />
        </g>
        {/* lavagna con il piano */}
        <rect x={64} y={58} width={38} height={27} rx={5} fill="#121a26" stroke="#2a3a4e" strokeWidth={1.5} />
        <rect x={70} y={64} width={20} height={2} rx={1} fill="#6ee7a8" opacity={0.85} />
        <rect x={70} y={69} width={26} height={2} rx={1} fill="#7c9cff" opacity={0.8} />
        <rect x={70} y={74} width={14} height={2} rx={1} fill="#a78bfa" opacity={0.8} />

        {workers.map((worker, index) => {
          const look = worker.look ?? WORKER_LOOKS[index % WORKER_LOOKS.length]!
          // 62 unità per postazione: scrivania, monitor a destra e spazio per
          // l'avambraccio del vicino. Le scrivanie si toccano, una panca sola.
          const x = 116 + index * 62
          return (
            <g key={worker.id} transform={`translate(${x} 0)`}>
              <Workstation ids={ids} index={index} />
              <g className="mc-worker" style={{ animationDelay: `${index * 0.32}s` }}>
                <Worker ids={ids} look={look} index={index} />
              </g>
              <rect x={-22} y={88} width={62} height={5} rx={2.5} fill={`url(#${ids.desk})`} />
              <rect x={-18} y={93} width={4} height={12} rx={2} fill="#2e231c" />
              <rect x={34} y={93} width={4} height={12} rx={2} fill="#2e231c" />
              <PcTower />
            </g>
          )
        })}
      </svg>
    </span>
  )
}
