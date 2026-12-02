import { describe, expect, it } from 'vitest'
import type { CharlieCodeConfig } from '../engine/types'
import { forgetWorkspace, rememberWorkspace } from './config-edit'

function config(partial: Partial<CharlieCodeConfig> = {}): CharlieCodeConfig {
  return {
    version: 1,
    providers: [],
    modelOverrides: {},
    defaultModel: '',
    fallbackModels: [],
    effort: 'medium',
    recentWorkspaces: [],
    ...partial
  } as CharlieCodeConfig
}

describe('forgetWorkspace', () => {
  it('drops the project from the recent list and keeps the rest in order', () => {
    const before = config({ workspace: '/p/a', recentWorkspaces: ['/p/a', '/p/b', '/p/c'] })
    expect(forgetWorkspace(before, '/p/b').recentWorkspaces).toEqual(['/p/a', '/p/c'])
  })

  it('leaves the open project alone: clearing it would leave the app without a folder', () => {
    const before = config({ workspace: '/p/a', recentWorkspaces: ['/p/b'] })
    expect(forgetWorkspace(before, '/p/a')).toBe(before)
  })

  it('does not duplicate a project reopened after being forgotten', () => {
    const forgotten = forgetWorkspace(config({ recentWorkspaces: ['/p/a', '/p/b'] }), '/p/a')
    expect(rememberWorkspace(forgotten, '/p/b').recentWorkspaces).toEqual(['/p/b'])
  })
})
