import { useEffect, useState } from 'react'
import {
  detectInstallMode,
  installLink,
  isStandalone,
  readBannerDismissed,
  saveBannerDismissed
} from './install'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/**
 * Small install banner and manual guide. Chrome and Edge get a one-tap prompt;
 * iPhone and Firefox show where the install command lives, because those
 * browsers do not expose one programmatically.
 */
export function InstallBanner(): React.JSX.Element | null {
  const [visible, setVisible] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null)
  const mode = detectInstallMode(navigator)
  const { local } = installLink(location.href)

  useEffect(() => {
    if (isStandalone(window) || readBannerDismissed(window.localStorage)) return
    const fromQr = new URLSearchParams(location.search).get('install') === '1'
    setVisible(true)
    if (fromQr) setGuideOpen(true)
    const listener = (event: Event): void => {
      event.preventDefault()
      setPromptEvent(event as InstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', listener)
    return () => window.removeEventListener('beforeinstallprompt', listener)
  }, [])

  if (!visible) return null

  const close = (): void => {
    saveBannerDismissed(window.localStorage)
    setVisible(false)
    setGuideOpen(false)
  }

  const install = async (): Promise<void> => {
    if (promptEvent) {
      await promptEvent.prompt().catch(() => undefined)
      close()
      return
    }
    setGuideOpen(true)
  }

  const instructions =
    mode === 'ios'
      ? 'Tocca il pulsante Condividi e poi «Aggiungi alla schermata Home».'
      : 'Apri il menu del browser e scegli «Installa app» o «Aggiungi alla schermata Home».'

  return (
    <>
      <div className="banner install-banner">
        <span>
          Installa CharlieCode Remoto sul telefono: si apre come un’app, senza barra del browser.
        </span>
        <div className="install-actions">
          <button className="primary tiny" onClick={() => void install()}>
            Installa
          </button>
          <button className="ghost tiny" onClick={close} aria-label="Chiudi">
            ✕
          </button>
        </div>
      </div>
      {guideOpen && (
        <div className="overlay" onClick={() => setGuideOpen(false)}>
          <div className="install-sheet" onClick={(event) => event.stopPropagation()}>
            <h2>Installa CharlieCode Remoto</h2>
            <p className="muted small">{instructions}</p>
            {local && (
              <p className="banner warn small">
                Stai usando un indirizzo locale: il telefono non può raggiungere questo computer.
                Apri la PWA dall’indirizzo del relay Cloudflare.
              </p>
            )}
            <div className="install-sheet-actions">
              <button className="primary" onClick={() => setGuideOpen(false)}>
                Ho capito
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
