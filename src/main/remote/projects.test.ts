import { describe, expect, it } from 'vitest'
import { normalizeRelayUrl, projectIdForPath, projectsFromPaths } from './projects'

describe('remote project helpers', () => {
  it('accepts only https relay URLs, plus localhost for development', () => {
    expect(normalizeRelayUrl('https://relay.example.com/')).toBe('https://relay.example.com')
    expect(normalizeRelayUrl(' http://localhost:8787/ ')).toBe('http://localhost:8787')
    expect(normalizeRelayUrl('http://relay.example.com')).toBe('')
    expect(normalizeRelayUrl('ftp://relay.example.com')).toBe('')
    expect(normalizeRelayUrl('not a url')).toBe('')
  })

  it('keeps project ids stable and labels free of absolute paths', () => {
    const first = projectIdForPath('/Users/carlo/projects/app')
    expect(first).toBe(projectIdForPath('/Users/carlo/projects/app/'))
    expect(first).not.toContain('carlo')

    const projects = projectsFromPaths([
      '/Users/carlo/projects/app',
      '/Users/carlo/projects/api',
      '/Users/carlo/projects/app'
    ])
    expect(projects).toHaveLength(2)
    expect(projects.map((project) => project.label)).toEqual(['app', 'api'])
    expect(projects.every((project) => !project.id.includes('/'))).toBe(true)
  })
})
