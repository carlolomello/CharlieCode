import { useEffect, useRef, useState } from 'react'
import type { TeamStatus } from '../../../shared/ipc'
import { MascotAvatar, resolveLook } from './Mascot'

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
  const selected = teams.find((team) => team.key === value)

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const project = teams.filter((team) => team.scope === 'project')
  const global = teams.filter((team) => team.scope === 'global')

  return (
    <div className="tp" ref={rootRef}>
      <button
        type="button"
        className={`tp-trigger ${selected ? 'has-team' : ''}`}
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={
          selected
            ? `Squadra attiva: ${selected.name} (${selected.scope === 'project' ? 'questo progetto' : 'tutti i progetti'})`
            : 'Scegli la squadra che Charlie può usare con task'
        }
      >
        <span className="tp-glyph" aria-hidden="true">
          ⬡
        </span>
        <span className="tp-trigger-text">
          <span className="tp-trigger-label">{selected ? selected.name : 'Squadra automatica'}</span>
          {selected && (
            <span className="tp-trigger-sub">
              {selected.scope === 'project' ? 'questo progetto' : 'tutti i progetti'} ·{' '}
              {selected.agents.length} agent{selected.agents.length === 1 ? 'e' : 'i'}
            </span>
          )}
        </span>
        <span className="tp-caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open && (
        <div className="tp-pop" role="listbox" aria-label="Scegli la squadra">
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
              <strong>Automatica</strong>
              <small>La prima squadra attiva: progetto prima, poi globale.</small>
            </span>
          </button>

          {project.length > 0 && (
            <div className="tp-group">
              <span className="tp-group-label">Questo progetto</span>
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
              <span className="tp-group-label">Tutti i progetti</span>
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
              Nessuna squadra ancora. Creane una con il wizard: vale per questo progetto o per
              tutti.
            </p>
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
              Gestisci squadre…
            </button>
          </div>
        </div>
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
          {!team.enabled && <em> · spenta</em>}
        </strong>
        <small>
          {team.agents.length === 0
            ? 'Nessun agente'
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
