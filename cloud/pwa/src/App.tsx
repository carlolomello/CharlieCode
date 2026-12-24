import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  parseRelayMessage,
  serializeRelayMessage,
  type RelayMessage,
  type RemotePermissionDecision,
  type RemoteProject,
  type RemoteSession,
  type RemoteSessionSummary
} from '../../../src/shared/remote'
import type { PermissionRequest, ToolLog } from '../../../src/engine/types'
import { InstallBanner } from './InstallBanner'
import { disablePush, enablePush, getPushState, type PushState } from './push'

interface Me {
  device: { id: string; name: string }
  desktop: { id: string; name: string }
}

interface UiMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  error?: string
  tools?: ToolLog[]
  pending?: boolean
}

interface PendingPermission {
  requestId: string
  request: PermissionRequest
}

function randomId(): string {
  return crypto.randomUUID()
}

function fromSession(session: RemoteSession): UiMessage[] {
  return session.messages.map((message) => ({
    id: message.id,
    role: message.role,
    content: message.content,
    createdAt: message.createdAt,
    ...(message.error ? { error: message.error } : {}),
    ...(message.tools ? { tools: message.tools } : {})
  }))
}

async function responseJson<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as T & { error?: string }
  if (!response.ok) throw new Error(data.error ?? `Errore HTTP ${response.status}`)
  return data
}

export default function App(): React.JSX.Element {
  const [checking, setChecking] = useState(true)
  const [me, setMe] = useState<Me | null>(null)
  const [pairCode, setPairCode] = useState(() => new URLSearchParams(location.search).get('pair') ?? '')
  const [deviceName, setDeviceName] = useState('Telefono')
  const [pairError, setPairError] = useState('')
  const [pairBusy, setPairBusy] = useState(false)

  const [wsConnected, setWsConnected] = useState(false)
  const [desktopOnline, setDesktopOnline] = useState(false)
  const [projects, setProjects] = useState<RemoteProject[]>([])
  const [allowWrites, setAllowWrites] = useState(false)
  const [sessions, setSessions] = useState<RemoteSessionSummary[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | undefined>()
  const [sessionTitle, setSessionTitle] = useState('Nuova chat')
  const [sessionProjectId, setSessionProjectId] = useState<string | undefined>()
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [mode, setMode] = useState<'plan' | 'build'>('plan')
  const [selectedProjectId, setSelectedProjectId] = useState('')
  const [permission, setPermission] = useState<PendingPermission | null>(null)
  const [notice, setNotice] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [push, setPush] = useState<PushState>({ supported: false, subscribed: false, enabled: false })
  const [pushBusy, setPushBusy] = useState(false)

  const socketRef = useRef<WebSocket | null>(null)
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const heartbeatTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const stoppedRef = useRef(false)
  const activeSessionRef = useRef<string | undefined>(undefined)
  const activeAssistantRef = useRef<{ requestId: string; messageId: string } | null>(null)
  const pairedRef = useRef(false)
  pairedRef.current = Boolean(me)

  const wsSend = useCallback((message: RelayMessage): void => {
    const socket = socketRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN) return
    socket.send(serializeRelayMessage(message))
  }, [])

  const closeSocket = useCallback((): void => {
    if (reconnectTimer.current) clearTimeout(reconnectTimer.current)
    reconnectTimer.current = undefined
    if (heartbeatTimer.current) clearInterval(heartbeatTimer.current)
    heartbeatTimer.current = undefined
    const socket = socketRef.current
    socketRef.current = null
    socket?.close()
    setWsConnected(false)
    setDesktopOnline(false)
  }, [])

  const handleMessage = useCallback(
    (message: RelayMessage): void => {
      switch (message.type) {
        case 'presence':
          setDesktopOnline(message.desktopOnline)
          break
        case 'workspaces':
          setProjects(message.projects)
          setAllowWrites(message.allowWrites === true)
          setSelectedProjectId((current) =>
            message.projects.some((project) => project.id === current)
              ? current
              : (message.projects[0]?.id ?? '')
          )
          break
        case 'sessions':
          setSessions(message.sessions)
          break
        case 'session':
          activeSessionRef.current = message.session.id
          setActiveSessionId(message.session.id)
          setSessionTitle(message.session.title)
          setSessionProjectId(message.session.projectId)
          setMessages(fromSession(message.session))
          setStreaming(false)
          setSidebarOpen(false)
          break
        case 'chat.started':
          if (message.error) {
            setStreaming(false)
            setNotice(message.error)
            const active = activeAssistantRef.current
            if (active?.requestId === message.requestId) {
              setMessages((items) =>
                items.map((item) =>
                  item.id === active.messageId
                    ? { ...item, pending: false, error: message.error }
                    : item
                )
              )
            }
            break
          }
          if (message.sessionId) {
            activeSessionRef.current = message.sessionId
            setActiveSessionId(message.sessionId)
          }
          if (!activeSessionRef.current) wsSend({ v: 1, type: 'sessions.list' })
          break
        case 'chat.event': {
          const active = activeAssistantRef.current
          if (!active || active.requestId !== message.requestId) break
          const event = message.event
          if (event.type === 'delta') {
            if (event.agentId) break
            setMessages((items) =>
              items.map((item) =>
                item.id === active.messageId
                  ? { ...item, content: item.content + event.text }
                  : item
              )
            )
          } else if (event.type === 'tool-call') {
            setMessages((items) =>
              items.map((item) => {
                if (item.id !== active.messageId) return item
                const tools = item.tools ?? []
                return {
                  ...item,
                  tools: [
                    ...tools.filter((tool) => tool.id !== event.id),
                    {
                      id: event.id,
                      name: event.name,
                      title: event.title,
                      input: event.input,
                      status: 'running'
                    }
                  ]
                }
              })
            )
          } else if (event.type === 'tool-result') {
            setMessages((items) =>
              items.map((item) => {
                if (item.id !== active.messageId) return item
                return {
                  ...item,
                  tools: (item.tools ?? []).map((tool) =>
                    tool.id === event.id
                      ? {
                          ...tool,
                          status: event.denied ? 'denied' : event.ok ? 'ok' : 'error',
                          summary: event.summary,
                          ...(event.diff ? { diff: event.diff } : {}),
                          ms: event.ms
                        }
                      : tool
                  )
                }
              })
            )
          } else if (event.type === 'error') {
            setMessages((items) =>
              items.map((item) =>
                item.id === active.messageId
                  ? { ...item, error: event.message, pending: false }
                  : item
              )
            )
            setStreaming(false)
          } else if (event.type === 'done') {
            setMessages((items) =>
              items.map((item) =>
                item.id === active.messageId
                  ? {
                      ...item,
                      pending: false,
                      ...(event.aborted ? { error: 'Interrotto.' } : {})
                    }
                  : item
              )
            )
            setStreaming(false)
            activeAssistantRef.current = null
            wsSend({ v: 1, type: 'sessions.list' })
            const sessionId = activeSessionRef.current
            if (sessionId) {
              wsSend({ v: 1, type: 'session.load', sessionId })
            }
          }
          break
        }
        case 'chat.session':
          activeSessionRef.current = message.sessionId
          setActiveSessionId(message.sessionId)
          setSessionTitle(message.title)
          wsSend({ v: 1, type: 'sessions.list' })
          break
        case 'permission.request':
          setPermission({ requestId: message.requestId, request: message.request })
          break
        case 'permission.resolved':
          setPermission((current) =>
            current?.request.id === message.permissionId ? null : current
          )
          break
        case 'desktop.offline':
          setDesktopOnline(false)
          setNotice('Desktop non connesso. Apri CharlieCode e attiva Lavoro remoto.')
          setStreaming(false)
          break
        case 'error':
          setNotice(message.message)
          break
        default:
          break
      }
    },
    [wsSend]
  )

  const connectSocket = useCallback((): void => {
    if (stoppedRef.current) return
    if (reconnectTimer.current) clearTimeout(reconnectTimer.current)
    if (heartbeatTimer.current) clearInterval(heartbeatTimer.current)
    const ticketResponse = fetch('/api/ws-ticket', { method: 'POST', credentials: 'include' })
      .then(async (response) => {
        if (response.status === 401) {
          setMe(null)
          return undefined
        }
        return responseJson<{ ticket: string }>(response)
      })
      .catch(() => undefined)
    void ticketResponse.then((ticket) => {
      if (!ticket || stoppedRef.current) return
      const socket = new WebSocket(
        `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?ticket=${encodeURIComponent(ticket.ticket)}`
      )
      socketRef.current = socket
      socket.addEventListener('open', () => {
        if (socketRef.current !== socket) return
        setWsConnected(true)
        setNotice('')
        wsSend({ v: 1, type: 'sessions.list' })
        heartbeatTimer.current = setInterval(() => wsSend({ v: 1, type: 'ping' }), 25_000)
      })
      socket.addEventListener('message', (event) => {
        if (socketRef.current !== socket || typeof event.data !== 'string') return
        const parsed = parseRelayMessage(event.data)
        if (parsed) handleMessage(parsed)
      })
      socket.addEventListener('close', () => {
        if (socketRef.current !== socket) return
        socketRef.current = null
        setWsConnected(false)
        setDesktopOnline(false)
        if (heartbeatTimer.current) clearInterval(heartbeatTimer.current)
        if (stoppedRef.current || !pairedRef.current) return
        reconnectTimer.current = setTimeout(() => connectSocket(), 2_000)
      })
      socket.addEventListener('error', () => {
        if (socketRef.current === socket) setWsConnected(false)
      })
    })
  }, [handleMessage, wsSend])

  const fetchMe = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/api/me', { credentials: 'include' })
      if (!response.ok) {
        setMe(null)
        return
      }
      setMe(await responseJson<Me>(response))
    } catch {
      setMe(null)
    }
  }, [])

  useEffect(() => {
    stoppedRef.current = false
    void fetchMe().finally(() => setChecking(false))
    return () => {
      stoppedRef.current = true
      closeSocket()
    }
  }, [closeSocket, fetchMe])

  useEffect(() => {
    if (!me) return
    connectSocket()
    return () => closeSocket()
  }, [me, connectSocket, closeSocket])

  // The bell is useful only once paired, and only if the relay has push keys.
  useEffect(() => {
    if (!me) return
    let cancelled = false
    void getPushState().then((state) => {
      if (!cancelled) setPush(state)
    })
    return () => {
      cancelled = true
    }
  }, [me])

  const claimPairing = useCallback(async (): Promise<void> => {
    const code = pairCode.replace(/\D/g, '')
    if (code.length !== 6) {
      setPairError('Inserisci il codice di 6 cifre mostrato sul desktop.')
      return
    }
    setPairBusy(true)
    setPairError('')
    try {
      await responseJson(
        await fetch('/api/pair/claim', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code, name: deviceName.trim() || 'Telefono' })
        })
      )
      await fetchMe()
      setPairCode('')
    } catch (error) {
      setPairError(error instanceof Error ? error.message : String(error))
    } finally {
      setPairBusy(false)
    }
  }, [deviceName, fetchMe, pairCode])

  const logout = useCallback(async (): Promise<void> => {
    stoppedRef.current = true
    closeSocket()
    await fetch('/api/logout', { method: 'POST', credentials: 'include' }).catch(() => undefined)
    stoppedRef.current = false
    setMe(null)
    setSessions([])
    setMessages([])
    setProjects([])
    setActiveSessionId(undefined)
    activeSessionRef.current = undefined
  }, [closeSocket])

  const newChat = useCallback((): void => {
    activeSessionRef.current = undefined
    setActiveSessionId(undefined)
    setSessionProjectId(undefined)
    setSessionTitle('Nuova chat')
    setMessages([])
    setInput('')
    setSidebarOpen(false)
  }, [])

  const togglePush = useCallback(async (): Promise<void> => {
    setPushBusy(true)
    setNotice('')
    try {
      setPush(push.subscribed ? await disablePush() : await enablePush())
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      setPushBusy(false)
    }
  }, [push.subscribed])

  // The manifest shortcut opens `/app/?new=1`: start a chat and clean the URL
  // so a reload does not open another empty chat.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (params.get('new') !== '1') return
    params.delete('new')
    const query = params.toString()
    history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`)
    newChat()
  }, [newChat])

  const backToList = useCallback((): void => {
    setSidebarOpen(true)
    setActiveSessionId(undefined)
    activeSessionRef.current = undefined
    setMessages([])
  }, [])

  const openSession = useCallback(
    (session: RemoteSessionSummary): void => {
      activeSessionRef.current = session.id
      setActiveSessionId(session.id)
      setSessionTitle(session.title)
      setSessionProjectId(session.projectId)
      setMessages([])
      wsSend({ v: 1, type: 'session.load', sessionId: session.id })
    },
    [wsSend]
  )

  const send = useCallback((): void => {
    const text = input.trim()
    if (!text || streaming) return
    if (!wsConnected || !desktopOnline) {
      setNotice('Desktop non connesso: accendi CharlieCode e riprova.')
      return
    }
    const projectId = sessionProjectId ?? selectedProjectId
    if (!activeSessionRef.current && !projectId) {
      setNotice('Nessun progetto abilitato dal desktop.')
      return
    }
    const requestId = randomId()
    const userMessageId = randomId()
    const assistantMessageId = randomId()
    const now = new Date().toISOString()
    setMessages((items) => [
      ...items,
      { id: userMessageId, role: 'user', content: text, createdAt: now },
      { id: assistantMessageId, role: 'assistant', content: '', createdAt: now, pending: true }
    ])
    setInput('')
    setStreaming(true)
    setNotice('')
    activeAssistantRef.current = { requestId, messageId: assistantMessageId }
    wsSend({
      v: 1,
      type: 'chat.start',
      payload: {
        requestId,
        ...(activeSessionRef.current ? { sessionId: activeSessionRef.current } : {}),
        userMessageId,
        assistantMessageId,
        ...(projectId ? { projectId } : {}),
        text,
        mode: allowWrites ? mode : 'plan'
      }
    })
  }, [allowWrites, desktopOnline, input, mode, selectedProjectId, sessionProjectId, streaming, wsConnected, wsSend])

  const stop = useCallback((): void => {
    const active = activeAssistantRef.current
    if (!active) return
    wsSend({ v: 1, type: 'chat.stop', requestId: active.requestId })
  }, [wsSend])

  const decidePermission = useCallback(
    (decision: RemotePermissionDecision): void => {
      if (!permission) return
      wsSend({
        v: 1,
        type: 'permission.decision',
        permissionId: permission.request.id,
        decision
      })
      setPermission(null)
    },
    [permission, wsSend]
  )

  const orderedSessions = useMemo(
    () => [...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [sessions]
  )

  if (checking) {
    return (
      <div className="screen center">
        <div className="brand-mark">C</div>
        <p className="muted">Controllo sessione…</p>
      </div>
    )
  }

  if (!me) {
    return (
      <div className="screen center">
        <div className="pair-card">
          <div className="brand-mark">C</div>
          <h1>CharlieCode Remoto</h1>
          <p className="muted">
            Apri CharlieCode sul desktop, vai in <strong>Impostazioni → Lavoro remoto</strong> e
            genera un codice. Il codice vale 5 minuti e collega un solo telefono.
          </p>
          <label className="field">
            <span>Codice di collegamento</span>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              value={pairCode}
              onChange={(event) => setPairCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void claimPairing()
              }}
            />
          </label>
          <label className="field">
            <span>Nome del telefono</span>
            <input
              maxLength={60}
              value={deviceName}
              onChange={(event) => setDeviceName(event.target.value)}
            />
          </label>
          {pairError && <div className="banner error">{pairError}</div>}
          <button className="primary wide" disabled={pairBusy} onClick={() => void claimPairing()}>
            {pairBusy ? 'Collegamento…' : 'Collega questo telefono'}
          </button>
          <p className="tiny muted">
            Il desktop resta l’unico posto dove girano codice, modelli e chiavi API. La PWA parla
            solo con il relay Cloudflare.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark small">C</span>
          <div>
            <div className="brand-title">CharlieCode</div>
            <div className="brand-sub">{me.desktop.name} · {me.device.name}</div>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`status-pill ${desktopOnline && wsConnected ? 'online' : 'offline'}`}>
            <span className="dot" />
            {desktopOnline && wsConnected ? 'Desktop online' : 'Desktop offline'}
          </span>
          {push.supported && push.enabled && (
            <button
              className={`ghost small ${push.subscribed ? 'push-on' : ''}`}
              disabled={pushBusy}
              onClick={() => void togglePush()}
              title={
                push.subscribed
                  ? 'Avvisi sul telefono attivi: tocca per spegnerli'
                  : 'Avvisami quando un turno finisce o serve un permesso'
              }
            >
              {push.subscribed ? '🔔 Avvisi attivi' : '🔔 Avvisi'}
            </button>
          )}
          <button className="ghost small" onClick={() => void logout()}>
            Esci
          </button>
        </div>
      </header>

      <InstallBanner />

      {!desktopOnline && (
        <div className="banner warn">
          Desktop non connesso. Apri CharlieCode sul computer con <strong>Lavoro remoto</strong>{' '}
          attivo. Le chat non sono disponibili finché il desktop è offline.
        </div>
      )}
      {!wsConnected && desktopOnline && <div className="banner warn">Riconnessione al relay…</div>}
      {notice && (
        <div className="banner error">
          {notice}
          <button className="ghost tiny" onClick={() => setNotice('')}>
            ✕
          </button>
        </div>
      )}

      <div className={`workspace ${activeSessionId ? 'has-session' : ''}`}>
        <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
          <div className="sidebar-block">
            <label className="field compact">
              <span>Progetto per una nuova chat</span>
              <select
                value={selectedProjectId}
                onChange={(event) => setSelectedProjectId(event.target.value)}
              >
                {projects.length === 0 && <option value="">Nessun progetto abilitato</option>}
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.label}
                  </option>
                ))}
              </select>
            </label>
            <button className="primary wide" disabled={!projects.length} onClick={newChat}>
              + Nuova chat
            </button>
            <p className="tiny muted">
              {allowWrites
                ? 'Modifiche remote attive: ogni scrittura o comando chiede conferma.'
                : 'Solo lettura e piano: il desktop non consente modifiche da remoto.'}
            </p>
          </div>
          <div className="session-list">
            {orderedSessions.length === 0 && (
              <p className="muted small pad">Nessuna chat disponibile.</p>
            )}
            {orderedSessions.map((session) => (
              <button
                key={session.id}
                className={`session-row ${session.id === activeSessionId ? 'active' : ''}`}
                onClick={() => openSession(session)}
              >
                <span className="session-title">{session.title}</span>
                <span className="session-meta">
                  {session.projectLabel ? `${session.projectLabel} · ` : 'Chat libera · '}
                  {session.messageCount} msg
                </span>
              </button>
            ))}
          </div>
        </aside>

        <main className="chat">
          {!activeSessionId && messages.length === 0 ? (
            <div className="empty">
              <div className="brand-mark">C</div>
              <h2>Da dove partiamo?</h2>
              <p className="muted">
                Scegli una chat a sinistra o apri una nuova chat sul progetto selezionato. Il
                lavoro gira sul tuo computer e torna qui in streaming.
              </p>
            </div>
          ) : (
            <>
              <div className="chat-head">
                <button className="ghost small back" onClick={backToList}>
                  ☰
                </button>
                <div>
                  <div className="chat-title">{sessionTitle}</div>
                  <div className="tiny muted">
                    {streaming ? 'Charlie sta lavorando…' : 'Pronto'}
                  </div>
                </div>
              </div>
              <div className="messages">
                {messages.map((message) => (
                  <article key={message.id} className={`msg ${message.role}`}>
                    <div className="msg-role">{message.role === 'user' ? 'Tu' : 'Charlie'}</div>
                    {message.tools && message.tools.length > 0 && (
                      <div className="tools">
                        {message.tools.map((tool) => (
                          <div key={tool.id} className={`tool ${tool.status}`}>
                            <span className="tool-name">{tool.name}</span>
                            <span className="tool-title">{tool.title}</span>
                            {tool.summary && <span className="tool-summary">{tool.summary}</span>}
                            {tool.diff && <pre className="diff">{tool.diff.unified.slice(0, 4000)}</pre>}
                          </div>
                        ))}
                      </div>
                    )}
                    {message.content && <div className="msg-body">{message.content}</div>}
                    {message.pending && !message.content && (
                      <div className="typing">
                        <span /> <span /> <span />
                      </div>
                    )}
                    {message.error && <div className="msg-error">{message.error}</div>}
                  </article>
                ))}
              </div>
              <div className="composer">
                {allowWrites && (
                  <div className="mode-row">
                    <button
                      className={`mode ${mode === 'plan' ? 'active' : ''}`}
                      onClick={() => setMode('plan')}
                    >
                      Pianifica
                    </button>
                    <button
                      className={`mode ${mode === 'build' ? 'active' : ''}`}
                      onClick={() => setMode('build')}
                    >
                      Costruisci
                    </button>
                  </div>
                )}
                <textarea
                  rows={3}
                  placeholder={
                    desktopOnline
                      ? 'Scrivi la richiesta… (Invio invia)'
                      : 'Desktop offline: accendi CharlieCode per scrivere…'
                  }
                  value={input}
                  disabled={!desktopOnline}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      send()
                    }
                  }}
                />
                <div className="composer-actions">
                  <span className="tiny muted">
                    {allowWrites ? 'Testo o comandi: conferma sul telefono' : 'Solo lettura e piano'}
                  </span>
                  {streaming ? (
                    <button className="ghost danger" onClick={stop}>
                      Interrompi
                    </button>
                  ) : (
                    <button
                      className="primary"
                      disabled={!input.trim() || !desktopOnline || !wsConnected}
                      onClick={send}
                    >
                      Invia
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </main>
      </div>

      {permission && (
        <div className="overlay">
          <div className="permission" role="dialog" aria-modal="true">
            <div className="permission-head">
              <span className={`risk ${permission.request.risk}`}>
                {permission.request.risk === 'high'
                  ? 'rischio alto'
                  : permission.request.risk === 'medium'
                    ? 'rischio medio'
                    : 'rischio basso'}
              </span>
              <h2>{permission.request.title}</h2>
            </div>
            <p className="muted small">{permission.request.detail}</p>
            {permission.request.command && (
              <pre className="permission-command">$ {permission.request.command}</pre>
            )}
            {permission.request.diff && (
              <pre className="diff">{permission.request.diff.unified.slice(0, 12_000)}</pre>
            )}
            <div className="permission-actions">
              <button className="ghost" onClick={() => decidePermission('deny')}>
                Nega
              </button>
              <button className="primary" onClick={() => decidePermission('allow')}>
                Consenti una volta
              </button>
            </div>
            <p className="tiny muted">
              «Consenti sempre» si decide solo dal desktop. La finestra locale vede la stessa
              richiesta.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
