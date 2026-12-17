import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { TeamStatus } from '../../../shared/ipc'
import { MascotAvatar, resolveLook } from './Mascot'
import { t } from '../i18n'

/**
 * Team selector shown in the topbar before and during a chat.
 *
 * The list always contains the global teams and the teams of the open project
 * only: `routing().teams` never reads another project's file. Teams are grouped
 * so a project-specific team cannot be mistaken for a global one.
 */
export function TeamPicker({
  teams,
  value,
  onChange,
  onManage
}: {
  teams: TeamStatus[]
  value: string
  onChange: (key: string) => void
  onManage: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const [popStyle, setPopStyle] = useState<CSSProperties | undefined>(undefined)
  const selected = teams.find((team) => team.key === value)

  // The picker sits at the right end of the topbar: anchoring the popover to
  // its left edge pushed the right half of the menu past the window edge.
  const placePop = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect || window.innerWidth <= 760) {
      setPopStyle(undefined)
      return
    }
    const margin = 12
    const gap = 8
    const width = Math.min(360, window.innerWidth - margin * 2)
    const left = Math.min(Math.max(rect.left, margin), window.innerWidth - margin - width)
    const below = window.innerHeight - rect.bottom - gap - margin
    const above = rect.top - gap - margin
    if (below < 220 && above > below) {
      const height = Math.min(440, above)
      setPopStyle({
        left,
        width,
        top: Math.max(margin, rect.top - gap - height),
        maxHeight: height
      })
    } else {
      setPopStyle({
        left,
        width,
        top: rect.bottom + gap,
        maxHeight: Math.max(160, Math.min(460, below))
      })
    }
  }, [])

  useEffect(() => {
    if (!open) return
    placePop()
    const onDown = (event: MouseEvent): void => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !popRef.current?.contains(target)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', placePop)
    window.addEventListener('scroll', placePop, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', placePop)
      window.removeEventListener('scroll', placePop, true)
    }
  }, [open, placePop])

  const project = teams.filter((team) => team.scope === 'project')
  const global = teams.filter((team) => team.scope === 'global')

  return (
    <div className="tp" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`tp-trigger ${selected ? 'has-team' : ''}`}
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={
          selected
            ? t("Squadra attiva: {0} ({1})", [selected.name, selected.scope === 'project' ? 'questo progetto' : 'tutti i progetti'])
            : t("Scegli la squadra che Charlie può usare con task")
        }
      >
        <span className="tp-glyph" aria-hidden="true">
          ⬡
        </span>
        <span className="tp-trigger-text">
          <span className="tp-trigger-label">{selected ? selected.name : t("Squadra automatica")}</span>
          {selected && (
            <span className="tp-trigger-sub">
              {selected.scope === 'project' ? t("questo progetto") : t("tutti i progetti")} ·{' '}
              {selected.agents.length} {t("agent")}{selected.agents.length === 1 ? 'e' : 'i'}
            </span>
          )}
        </span>
        <span className="tp-caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open &&
        createPortal(
        <div
          ref={popRef}
          className="tp-pop"
          role="listbox"
          aria-label={t("Scegli la squadra")}
          style={popStyle}
        >
          <button
            type="button"
            className={`tp-option ${!value ? 'active' : ''}`}
            role="option"
            aria-selected={!value}
            onClick={() => {
              onChange('')
              setOpen(false)
            }}
          >
            <span className="tp-option-glyph auto" aria-hidden="true">
              ✦
            </span>
            <span className="tp-option-body">
              <strong>{t("Automatica")}</strong>
              <small>{t("La prima squadra attiva: progetto prima, poi globale.")}</small>
            </span>
          </button>

          {project.length > 0 && (
            <div className="tp-group">
              <span className="tp-group-label">{t("Questo progetto")}</span>
              {project.map((team) => (
                <TeamOption
                  key={team.key}
                  team={team}
                  active={team.key === value}
                  onPick={() => {
                    onChange(team.key)
                    setOpen(false)
                  }}
                />
              ))}
            </div>
          )}

          {global.length > 0 && (
            <div className="tp-group">
              <span className="tp-group-label">{t("Tutti i progetti")}</span>
              {global.map((team) => (
                <TeamOption
                  key={team.key}
                  team={team}
                  active={team.key === value}
                  onPick={() => {
                    onChange(team.key)
                    setOpen(false)
                  }}
                />
              ))}
            </div>
          )}

          {teams.length === 0 && (
            <p className="tp-empty">
              {t("Nessuna squadra ancora. Creane una con il wizard: vale per questo progetto o per tutti.")}</p>
          )}

          <div className="tp-pop-foot">
            <button
              type="button"
              className="ghost small"
              onClick={() => {
                setOpen(false)
                onManage()
              }}
            >
              {t("Gestisci squadre…")}</button>
          </div>
        </div>,
          document.body
        )}
    </div>
  )
}

function TeamOption({
  team,
  active,
  onPick
}: {
  team: TeamStatus
  active: boolean
  onPick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={`tp-option ${active ? 'active' : ''} ${team.enabled ? '' : 'off'}`}
      role="option"
      aria-selected={active}
      onClick={onPick}
    >
      <span className="tp-avatars" aria-hidden="true">
        {team.agents.slice(0, 3).map((agent, index) => (
          <MascotAvatar
            key={`${agent.id}-${index}`}
            look={resolveLook(agent.mascot, index)}
            size={26}
          />
        ))}
      </span>
      <span className="tp-option-body">
        <strong>
          {team.name}
          {!team.enabled && <em> {t("· spenta")}</em>}
        </strong>
        <small>
          {team.agents.length === 0
            ? t("Nessun agente")
            : team.agents
                .slice(0, 4)
                .map((agent) => agent.name)
                .join(' · ') + (team.agents.length > 4 ? '…' : '')}
        </small>
      </span>
      {active && (
        <span className="tp-check" aria-hidden="true">
          ✓
        </span>
      )}
    </button>
  )
}
