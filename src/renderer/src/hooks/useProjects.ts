import { useCallback, useMemo } from 'react'
import type { AppInfo } from '../../../shared/ipc'
import { baseName } from '../format'
import { t } from '../i18n'

/**
 * The project list: the open folder plus the recent ones.
 *
 * Opening or forgetting a project touches three things at once (the folder the
 * next turn writes into, the sidebar list, the sessions shown), so the rule
 * lives in one place instead of being spread across the shell's handlers.
 */
export interface ProjectsOptions {
  /** The open folder. It lives in the shell because `useChat` needs it too. */
  workspace: string | undefined
  setWorkspace: (path: string | undefined) => void
  info: AppInfo | null
  setInfo: (next: AppInfo | null | ((current: AppInfo | null) => AppInfo | null)) => void
  /** A project switch ends the open chat: keeping it would write into a folder you left. */
  onProjectOpened: () => void
  refreshSessions: () => Promise<void>
  onError: (message: string) => void
}

export interface ProjectsState {
  projects: string[]
  switchProject: (path: string) => Promise<void>
  removeProject: (path: string) => Promise<void>
  pickWorkspace: () => Promise<void>
}

export function useProjects({
  workspace,
  setWorkspace,
  info,
  setInfo,
  onProjectOpened,
  refreshSessions,
  onError
}: ProjectsOptions): ProjectsState {
  /** The open one first, then the recent ones, without duplicates. */
  const projects = useMemo(() => {
    const list = [workspace, ...(info?.recentWorkspaces ?? [])].filter(
      (entry): entry is string => Boolean(entry)
    )
    return list.filter((entry, index) => list.indexOf(entry) === index)
  }, [workspace, info?.recentWorkspaces])

  const switchProject = useCallback(
    async (path: string): Promise<void> => {
      if (path === workspace) return
      try {
        const result = await window.charliecode.useWorkspace(path)
        if (!result.path) return
        setWorkspace(result.path)
        onProjectOpened()
        await refreshSessions()
        setInfo(await window.charliecode.info())
      } catch (cause) {
        onError(cause instanceof Error ? cause.message : String(cause))
      }
    },
    [workspace, setWorkspace, onProjectOpened, refreshSessions, setInfo, onError]
  )

  /** Forgets a project from the sidebar; the folder and its chats are untouched. */
  const removeProject = useCallback(
    async (path: string): Promise<void> => {
      if (path === workspace) return
      if (
        !window.confirm(
          t("Rimuovere «{0}» dalla lista dei progetti?\n\nLa cartella e le sue chat restano salvate: per riaprirla basta sceglierla di nuovo.", [baseName(path)])
        )
      ) {
        return
      }
      const result = await window.charliecode.forgetWorkspace(path)
      setInfo((current) =>
        current ? { ...current, recentWorkspaces: result.recentWorkspaces } : current
      )
    },
    [workspace, setInfo]
  )

  const pickWorkspace = useCallback(async (): Promise<void> => {
    const result = await window.charliecode.pickWorkspace()
    const picked = result.path
    if (!picked) return
    setWorkspace(picked)
    onProjectOpened()
    setInfo((current) =>
      current
        ? {
            ...current,
            workspacePath: picked,
            recentWorkspaces: [
              picked,
              ...current.recentWorkspaces.filter((entry) => entry !== picked)
            ].slice(0, 8)
          }
        : current
    )
    await refreshSessions()
  }, [refreshSessions, onProjectOpened, setInfo, setWorkspace])

  return { projects, switchProject, removeProject, pickWorkspace }
}
