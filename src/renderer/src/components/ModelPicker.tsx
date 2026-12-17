import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'

export interface ModelOption {
  key: string
  label: string
  /** Provider shown above the entry, so a filtered list still reads in context. */
  group: string
}

interface ModelPickerProps {
  options: ModelOption[]
  value: string
  onChange: (key: string) => void
  disabled?: boolean
  title?: string
  /** Starred keys, shown in their own group above the providers. */
  favorites?: string[]
  /** Stars an entry, or takes the star away when it is already starred. */
  onToggleFavorite?: (key: string) => void
}

/**
 * The topbar model picker.
 *
 * A router can expose hundreds of models, and a native `<select>` cannot be
 * searched: you scroll a list that only shows one entry at a time. This is a
 * combobox with its own filter, grouped results and keyboard navigation, so
 * switching model stays a two-keystroke action.
 *
 * Starring is what makes a long catalog usable: the few models actually used
 * come first, and the rest stays reachable below.
 */
export function ModelPicker({
  options,
  value,
  onChange,
  disabled,
  title,
  favorites = [],
  onToggleFavorite
}: ModelPickerProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [popStyle, setPopStyle] = useState<CSSProperties | undefined>(undefined)

  const selected = options.find((option) => option.key === value)
  const favoriteSet = useMemo(() => new Set(favorites), [favorites])

  /**
   * Favorites first, then everything else. This is the flat order the keyboard
   * walks, and the groups below follow it, so index and render stay aligned.
   */
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const matching = needle
      ? options.filter((option) =>
          `${option.label} ${option.group} ${option.key}`.toLowerCase().includes(needle)
        )
      : options
    return [
      ...matching.filter((option) => favoriteSet.has(option.key)),
      ...matching.filter((option) => !favoriteSet.has(option.key))
    ]
  }, [options, query, favoriteSet])

  const starred = useMemo(
    () => filtered.filter((option) => favoriteSet.has(option.key)),
    [filtered, favoriteSet]
  )

  /** Flat index per key, so a row knows its place without scanning the list. */
  const indexOf = useMemo(() => {
    const map = new Map<string, number>()
    filtered.forEach((option, index) => map.set(option.key, index))
    return map
  }, [filtered])

  const groups = useMemo(() => {
    const map = new Map<string, ModelOption[]>()
    for (const option of filtered) {
      if (favoriteSet.has(option.key)) continue
      const list = map.get(option.group) ?? []
      list.push(option)
      map.set(option.group, list)
    }
    return [...map.entries()]
  }, [filtered, favoriteSet])

  // The highlighted row must stay inside the filtered list when it shrinks.
  const current = filtered.length === 0 ? -1 : Math.min(active, filtered.length - 1)

  // Fixed coordinates keep the drop-down inside the window when the picker
  // sits near an edge, and let it escape scrolling containers that would clip
  // it (the team wizard body, the settings drawer).
  const placePop = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect || window.innerWidth <= 560) {
      setPopStyle(undefined)
      return
    }
    const margin = 12
    const gap = 8
    const width = Math.min(Math.max(rect.width, 300), window.innerWidth - margin * 2)
    const left = Math.min(Math.max(rect.left, margin), window.innerWidth - margin - width)
    const below = window.innerHeight - rect.bottom - gap - margin
    const above = rect.top - gap - margin
    if (below < 220 && above > below) {
      const height = Math.min(380, above)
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
        maxHeight: Math.max(160, Math.min(420, below))
      })
    }
  }, [])

  useEffect(() => {
    if (!open) return
    placePop()
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !popRef.current?.contains(target)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('resize', placePop)
    window.addEventListener('scroll', placePop, true)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('resize', placePop)
      window.removeEventListener('scroll', placePop, true)
    }
  }, [open, placePop])

  useEffect(() => {
    if (!open) return
    listRef.current
      ?.querySelector("[data-active=\"true\"]")
      ?.scrollIntoView({ block: 'nearest' })
  }, [open, current])

  const show = (): void => {
    // Same order the open list will render: favorites first, then the rest.
    const ordered = [
      ...options.filter((option) => favoriteSet.has(option.key)),
      ...options.filter((option) => !favoriteSet.has(option.key))
    ]
    const index = ordered.findIndex((option) => option.key === value)
    setQuery('')
    setActive(index >= 0 ? index : 0)
    setOpen(true)
    window.setTimeout(() => inputRef.current?.focus(), 0)
  }

  const choose = (key: string): void => {
    setOpen(false)
    if (key !== value) onChange(key)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive(Math.min(current + 1, filtered.length - 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive(Math.max(current - 1, 0))
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const option = filtered[current]
      if (option) choose(option.key)
      return
    }
    if (event.key === 'Escape') {
      // Esc closes the picker, not the drawer behind it.
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
  }

  const row = (option: ModelOption): React.JSX.Element => {
    const index = indexOf.get(option.key) ?? -1
    const isFavorite = favoriteSet.has(option.key)
    return (
      <div
        key={option.key}
        className={`model-picker-row ${index === current ? 'active' : ''}`}
      >
        <button
          type="button"
          role="option"
          aria-selected={option.key === value}
          data-active={index === current}
          className={`model-picker-option ${option.key === value ? 'selected' : ''}`}
          title={option.key}
          onMouseEnter={() => setActive(index)}
          onClick={() => choose(option.key)}
        >
          {option.label}
        </button>
        {onToggleFavorite && option.key && (
          <button
            type="button"
            className={`model-picker-star ${isFavorite ? 'on' : ''}`}
            aria-pressed={isFavorite}
            aria-label={isFavorite ? t("Togli dai preferiti") : t("Metti tra i preferiti")}
            title={isFavorite ? t("Togli dai preferiti") : t("Metti tra i preferiti")}
            onClick={() => onToggleFavorite(option.key)}
          >
            {isFavorite ? '★' : '☆'}
          </button>
        )}
      </div>
    )
  }

  return (
    <div className={`model-picker ${open ? 'open' : ''}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="select model-select model-picker-trigger"
        onClick={() => (open ? setOpen(false) : show())}
        disabled={disabled}
        title={title ?? selected?.key ?? ''}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t("Scegli il modello")}
      >
        <span className="model-picker-value">
          {selected ? selected.label : options.length === 0 ? t("nessun modello") : t("scegli un modello")}
        </span>
        <span className="model-picker-caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open &&
        createPortal(
        <div ref={popRef} className="model-picker-pop" style={popStyle}>
          <input
            ref={inputRef}
            className="model-picker-search"
            value={query}
            placeholder={t("Cerca modello o provider…")}
            aria-label={t("Cerca modello")}
            role="combobox"
            aria-expanded="true"
            aria-controls="model-picker-list"
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
          />
          <div className="model-picker-list" id="model-picker-list" role="listbox" ref={listRef}>
            {filtered.length === 0 && (
              <div className="model-picker-empty">{t("Nessun modello per «")}{query.trim()}»</div>
            )}
            {starred.length > 0 && (
              <div className="model-picker-group">
                <div className="model-picker-group-label">{t("Preferiti")}</div>
                {starred.map((option) => row(option))}
              </div>
            )}
            {groups.map(([group, entries]) => (
              <div key={group} className="model-picker-group">
                <div className="model-picker-group-label">{group}</div>
                {entries.map((option) => row(option))}
              </div>
            ))}
          </div>
        </div>,
          document.body
        )}
    </div>
  )
}
