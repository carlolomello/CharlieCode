import type { CharlieCodeConfig } from '../engine/types'

/**
 * Config mutations that more than one module needs.
 *
 * Pure and small on purpose: a handler loads the config, applies one of these
 * and saves, so the rule about what "opening a project" means exists once.
 */

/** Puts `workspace` in front of the recent list, keeping the last eight. */
export function rememberWorkspace(config: CharlieCodeConfig, workspace: string): CharlieCodeConfig {
  const recent = [workspace, ...config.recentWorkspaces.filter((entry) => entry !== workspace)]
  return { ...config, workspace, recentWorkspaces: recent.slice(0, 8) }
}
