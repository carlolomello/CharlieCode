import type { ReactNode } from 'react'

/**
 * A short, friendly explanation block used across the wizards.
 *
 * The app is also for people who do not write code: each step needs to say
 * what it is for and what to do, in plain words, before asking for a choice.
 */
export function GuideBox({
  title,
  glyph = '✦',
  tone,
  children
}: {
  title: string
  glyph?: string
  tone?: 'tip' | 'warn'
  children: ReactNode
}): React.JSX.Element {
  return (
    <section className={`guide-box ${tone ?? ''}`}>
      <div className="guide-box-head">
        <span className="guide-box-glyph" aria-hidden="true">
          {glyph}
        </span>
        <h4>{title}</h4>
      </div>
      <div className="guide-box-body">{children}</div>
    </section>
  )
}
