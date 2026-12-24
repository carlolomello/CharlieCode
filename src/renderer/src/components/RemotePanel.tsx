import { useCallback, useEffect, useState } from 'react'
import type { RemoteStatus } from '../../../shared/remote'
import { QrCode } from './QrCode'
import { t } from '../i18n'

interface RemotePanelProps {
  onError: (message: string) => void
}

/**
 * Settings section for remote work: one switch, one relay URL, a project
 * allow-list and the one-time code that pairs a phone. The desktop secret
 * never reaches the renderer; this panel only talks to the bridge.
 */
export function RemotePanel({ onError }: RemotePanelProps): React.JSX.Element {
  const [status, setStatus] = useState<RemoteStatus | null>(null)
  const [relayUrl, setRelayUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await window.charliecode.remoteStatus()
      setStatus(next)
      setRelayUrl((previous) => previous || next.relayUrl)
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error))
    }
  }, [onError])

  useEffect(() => {
    void refresh()
    const off = window.charliecode.onRemoteChanged((next) => {
      setStatus(next)
      setRelayUrl(next.relayUrl)
    })
    return off
  }, [refresh])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const update = useCallback(
    async (patch: Parameters<typeof window.charliecode.remoteUpdate>[0]): Promise<void> => {
      setBusy(true)
      try {
        const next = await window.charliecode.remoteUpdate(patch)
        setStatus(next)
        setRelayUrl(next.relayUrl)
      } catch (error) {
        onError(error instanceof Error ? error.message : String(error))
      } finally {
        setBusy(false)
      }
    },
    [onError]
  )

  const saveRelayUrl = useCallback(async (): Promise<void> => {
    await update({ relayUrl })
  }, [relayUrl, update])

  const startPairing = useCallback(async (): Promise<void> => {
    setBusy(true)
    setCopied(false)
    try {
      await window.charliecode.remotePairingStart()
      await refresh()
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }, [onError, refresh])

  const revoke = useCallback(
    async (id: string): Promise<void> => {
      setBusy(true)
      try {
        const next = await window.charliecode.remoteRevokeDevice(id)
        setStatus(next)
      } catch (error) {
        onError(error instanceof Error ? error.message : String(error))
      } finally {
        setBusy(false)
      }
    },
    [onError]
  )

  const toggleProject = useCallback(
    async (id: string, enabled: boolean): Promise<void> => {
      const current = status?.enabledProjectIds ?? []
      const next = enabled ? [...current, id] : current.filter((entry) => entry !== id)
      await update({ enabledProjectIds: next })
    },
    [status, update]
  )

  const copyLink = useCallback(async (): Promise<void> => {
    if (!status?.pairUrl) return
    try {
      await navigator.clipboard.writeText(status.pairUrl)
      setCopied(true)
    } catch {
      onError(t("Copia non riuscita: seleziona il link e copialo a mano."))
    }
  }, [onError, status])

  const remaining = status?.pairingExpiresAt
    ? Math.max(0, Math.floor((new Date(status.pairingExpiresAt).getTime() - now) / 1000))
    : 0
  const enabledProjects = new Set(status?.enabledProjectIds ?? [])

  return (
    <>
      <h3 id="set-remote">{t("Lavoro remoto")}</h3>
      <p className="muted small">
        {t("Collega un telefono con la PWA e lavora sui progetti abilitati. Il codice resta sul desktop: il relay Cloudflare inoltra i messaggi, non esegue l’agente e non salva chat o diff.")}
      </p>

      <div className="provider">
        <div className="provider-head">
          <label className="provider-toggle">
            <input
              type="checkbox"
              checked={status?.enabled === true}
              disabled={busy || !status}
              onChange={(event) => void update({ enabled: event.target.checked })}
            />
            <span className="provider-label">{t("Attiva lavoro remoto")}</span>
          </label>
          <span className={`key-state ${status?.connected ? 'ok' : 'warn'}`}>
            {status?.connected
              ? t("collegato")
              : status?.enabled
                ? t("non collegato")
                : t("spento")}
          </span>
        </div>
        {status?.error && <div className="message-error">{status.error}</div>}
        <p className="muted small">
          {t("Il desktop apre una connessione in uscita verso Cloudflare: nessuna porta aperta e nessun accesso diretto al computer. Funziona solo con CharlieCode aperto.")}
        </p>
      </div>

      <h3>{t("Relay Cloudflare")}</h3>
      <p className="muted small">
        {t("URL del Worker pubblicato, per esempio https://charliecode-remote.tuonome.workers.dev. Dopo il deploy puoi incollarlo qui.")}
      </p>
      <div className="skill-install">
        <input
          placeholder="https://charliecode-remote.…workers.dev"
          value={relayUrl}
          onChange={(event) => setRelayUrl(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void saveRelayUrl()
          }}
        />
        <button
          className="ghost"
          disabled={busy || !relayUrl.trim() || relayUrl.trim() === status?.relayUrl}
          onClick={() => void saveRelayUrl()}
        >
          {t("Salva URL")}
        </button>
      </div>

      <h3>{t("Progetti visibili dal telefono")}</h3>
      {(status?.projects.length ?? 0) === 0 ? (
        <p className="muted small">{t("Apri almeno un progetto in CharlieCode perché compaia qui.")}</p>
      ) : (
        <div className="plugins">
          {status?.projects.map((project) => (
            <label key={project.id} className="provider-toggle small-toggle">
              <input
                type="checkbox"
                checked={enabledProjects.has(project.id)}
                disabled={busy || !status.enabled}
                onChange={(event) => void toggleProject(project.id, event.target.checked)}
              />
              <span>{project.label}</span>
            </label>
          ))}
        </div>
      )}

      <h3>{t("Permessi da remoto")}</h3>
      <label className="provider-toggle small-toggle">
        <input
          type="checkbox"
          checked={status?.allowWrites === true}
          disabled={busy || !status?.enabled}
          onChange={(event) => void update({ allowWrites: event.target.checked })}
        />
        <span>{t("Consenti modifiche da remoto (scrivi e comandi)")}</span>
      </label>
      <p className="muted small">
        {t("Spento: dal telefono si può solo esplorare e pianificare. Acceso: ogni scrittura o comando chiede comunque conferma; «Consenti sempre» resta solo sul desktop.")}
      </p>

      <h3>{t("Collega un telefono")}</h3>
      {status?.pairingCode && remaining > 0 ? (
        <div className="provider">
          <div className="remote-code" aria-label={t("Codice di collegamento")}>
            {status.pairingCode}
          </div>
          <p className="muted small">
            {t("Scade tra {0} secondi. Apri la PWA e inserisci questo codice una sola volta.", [remaining])}
          </p>
          {status.pairUrl && (
            <>
              <div className="remote-qr-wrap">
                <QrCode value={status.pairUrl} />
                <p className="muted small">
                  {t("Inquadra il codice con la fotocamera del telefono: la PWA si apre già col codice inserito.")}
                </p>
              </div>
              <div className="remote-link">
                <code>{status.pairUrl}</code>
              </div>
              <div className="setup-actions">
                <button className="ghost small" onClick={() => void copyLink()}>
                  {copied ? t("Link copiato") : t("Copia link PWA")}
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <p className="muted small">
          {status?.enabled && (status?.enabledProjectIds.length ?? 0) === 0
            ? t("Abilita almeno un progetto prima di generare il codice.")
            : t("Il codice dura 5 minuti e vale per un solo telefono.")}
        </p>
      )}
      <div className="setup-actions">
        <button
          className="primary"
          disabled={busy || !status?.enabled || !status?.relayUrl || (status?.enabledProjectIds.length ?? 0) === 0}
          onClick={() => void startPairing()}
        >
          {t("Genera codice")}
        </button>
      </div>

      <h3>{t("Telefoni collegati")}</h3>
      {(status?.devices.length ?? 0) === 0 ? (
        <p className="muted small">{t("Nessun telefono collegato.")}</p>
      ) : (
        <div className="plugins">
          {status?.devices.map((device) => (
            <div key={device.id} className="provider-head">
              <div>
                <strong>{device.name}</strong>{' '}
                <span className="muted small">
                  {t("collegato il {0}", [new Date(device.createdAt).toLocaleDateString()])}
                </span>
              </div>
              <button
                className="ghost small danger-text"
                disabled={busy}
                onClick={() => void revoke(device.id)}
              >
                {t("Revoca")}
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
