import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  deleteTeam,
  ensureRoutingFile,
  listTeams,
  parseRouting,
  parseTeamInput,
  readRouting,
  readRoutingForTeam,
  ROUTING_FILE,
  ROUTING_TEMPLATE,
  saveTeam
} from './routing'

describe('routing', () => {
  let root: string | undefined

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true })
    root = undefined
  })

  it('legge ruoli, modelli e effort', () => {
    const config = parseRouting(
      `enabled: true
roles:
  explorer:
    model: cheap::small
    effort: low
  implementer:
    model: cli:agent-one::fast
    effort: high
`
    )

    expect(config.enabled).toBe(true)
    expect(config.error).toBeUndefined()
    expect(config.roles.explorer).toEqual({ modelKey: 'cheap::small', effort: 'low' })
    expect(config.roles.implementer).toEqual({
      modelKey: 'cli:agent-one::fast',
      effort: 'high'
    })
  })

  it('resta spento se enabled non è true', () => {
    const config = parseRouting('enabled: false\nroles:\n  explorer:\n    model: a::b\n')
    expect(config.enabled).toBe(false)
    expect(config.roles.explorer?.modelKey).toBe('a::b')
  })

  it('segnala YAML non valido senza lanciare', () => {
    const config = parseRouting('roles: [\n  non chiuso')
    expect(config.enabled).toBe(false)
    expect(config.error).toMatch(/YAML non valido/)
  })

  it('scarta i ruoli sconosciuti e gli effort non validi, tenendo i buoni', () => {
    const config = parseRouting(
      `enabled: true
roles:
  architect:
    model: a::b
  explorer:
    model: a::b
    effort: turbo
  reviewer:
    model: a::b
`
    )

    expect(config.enabled).toBe(true)
    expect(Object.keys(config.roles)).toEqual(['reviewer'])
    expect(config.roles.explorer).toBeUndefined()
    expect(config.roles.reviewer?.modelKey).toBe('a::b')
    expect(config.error).toMatch(/Ruolo sconosciuto/)
    expect(config.error).toMatch(/effort "turbo"/)
  })

  it('preferisce il file del progetto e usa quello globale come riserva', async () => {
    root = await mkdtemp(join(tmpdir(), 'charliecode-routing-'))
    const project = join(root, 'project')
    const home = join(root, 'home')
    await mkdir(join(project, '.charliecode'), { recursive: true })
    await mkdir(join(home, '.charliecode'), { recursive: true })

    await writeFile(
      join(home, '.charliecode', ROUTING_FILE),
      'enabled: true\nroles:\n  explorer:\n    model: home::model\n'
    )
    expect((await readRouting(project, home)).roles.explorer?.modelKey).toBe('home::model')

    await writeFile(
      join(project, '.charliecode', ROUTING_FILE),
      'enabled: true\nroles:\n  explorer:\n    model: project::model\n'
    )
    expect((await readRouting(project, home)).roles.explorer?.modelKey).toBe('project::model')
  })

  it('legge la squadra libera con modello, skill, istruzioni e mascotte', () => {
    const config = parseRouting(
      `enabled: true
agents:
  - id: Analista
    name: Analista
    role: reviewer
    model: cheap::small
    effort: low
    skills: [Code-Review, typecheck]
    instructions: agents/analista.md
    mascot: { skin: skin3, hairStyle: bun, shirt: shirt3, accessory: bindi }
  - id: dev
    name: Dev
    role: implementer
`
    )

    expect(config.enabled).toBe(true)
    expect(config.error).toBeUndefined()
    expect(config.agents).toHaveLength(2)
    expect(config.agents[0]).toMatchObject({
      id: 'analista',
      name: 'Analista',
      role: 'reviewer',
      modelKey: 'cheap::small',
      effort: 'low',
      skills: ['code-review', 'typecheck'],
      instructionsFile: 'agents/analista.md',
      mascot: { skin: 'skin3', hairStyle: 'bun', shirt: 'shirt3', accessory: 'bindi' }
    })
    expect(config.agents[1]).toMatchObject({ id: 'dev', name: 'Dev', role: 'implementer' })
  })

  it('scarta agenti con ruolo o percorso istruzioni non validi', () => {
    const config = parseRouting(
      `enabled: true
agents:
  - id: rotto
    name: Rotto
    role: architect
  - id: fuori
    name: Fuori
    role: explorer
    instructions: ../../etc/passwd.md
  - id: ok
    name: Ok
    role: explorer
`
    )

    expect(config.agents.map((agent) => agent.id)).toEqual(['fuori', 'ok'])
    expect(config.agents[0]?.instructionsFile).toBeUndefined()
    expect(config.error).toMatch(/architect/)
  })

  it('carica il contenuto del file .md accanto a routing.yaml', async () => {
    root = await mkdtemp(join(tmpdir(), 'charliecode-team-'))
    const project = join(root, 'project')
    const home = join(root, 'home')
    await mkdir(join(project, '.charliecode', 'agents'), { recursive: true })
    await writeFile(
      join(project, '.charliecode', ROUTING_FILE),
      'enabled: true\nagents:\n  - id: analista\n    name: Analista\n    role: reviewer\n    instructions: agents/analista.md\n'
    )
    await writeFile(
      join(project, '.charliecode', 'agents', 'analista.md'),
      '# Analista\n\nSolo fatti verificati.\n'
    )

    const routing = await readRouting(project, home)
    expect(routing.agents[0]?.instructions).toBe('# Analista\n\nSolo fatti verificati.')
  })

  it('salva squadra e file .md, preservando i ruoli legacy', async () => {
    root = await mkdtemp(join(tmpdir(), 'charliecode-team-save-'))
    const project = join(root, 'project')
    const home = join(root, 'home')
    await mkdir(join(project, '.charliecode'), { recursive: true })
    await writeFile(
      join(project, '.charliecode', ROUTING_FILE),
      'enabled: true\nroles:\n  explorer:\n    model: cheap::small\n'
    )

    const input = parseTeamInput({
      enabled: true,
      agents: [
        {
          name: 'Analista',
          role: 'reviewer',
          modelKey: 'gpt::x',
          skills: ['typecheck'],
          instructions: '# Analista\n\nControlla i tipi.',
          mascot: { skin: 'skin3' }
        },
        { name: 'Analista', role: 'explorer' }
      ]
    })
    const saved = await saveTeam(project, home, input)

    expect(saved.written).toContain(join(project, '.charliecode', 'agents', 'analista.md'))
    expect(await readFile(join(project, '.charliecode', 'agents', 'analista.md'), 'utf8')).toContain(
      'Controlla i tipi.'
    )

    const reloaded = await readRouting(project, home)
    expect(reloaded.enabled).toBe(true)
    expect(reloaded.roles.explorer?.modelKey).toBe('cheap::small')
    expect(reloaded.agents.map((agent) => agent.id)).toEqual(['analista', 'analista-2'])
    expect(reloaded.agents[0]).toMatchObject({
      name: 'Analista',
      role: 'reviewer',
      modelKey: 'gpt::x',
      skills: ['typecheck'],
      instructionsFile: 'agents/analista.md',
      instructions: '# Analista\n\nControlla i tipi.',
      mascot: { skin: 'skin3' }
    })
    expect(reloaded.agents[1]?.instructionsFile).toBeUndefined()
  })

  it('senza progetto aperto salva nel file globale e spegne la squadra vuota', async () => {
    root = await mkdtemp(join(tmpdir(), 'charliecode-team-global-'))
    const home = join(root, 'home')

    const saved = await saveTeam(undefined, home, parseTeamInput({ enabled: true, agents: [] }))
    expect(saved.enabled).toBe(false)
    expect(existsSync(join(home, '.charliecode', ROUTING_FILE))).toBe(true)
  })

  it('tiene separate le squadre globali e quelle del solo progetto aperto', async () => {
    root = await mkdtemp(join(tmpdir(), 'charliecode-teams-'))
    const project = join(root, 'project')
    const other = join(root, 'other')
    const home = join(root, 'home')
    await mkdir(join(project, '.charliecode'), { recursive: true })
    await mkdir(join(other, '.charliecode'), { recursive: true })

    await saveTeam(
      undefined,
      home,
      parseTeamInput({ name: 'Globale', enabled: true, agents: [{ name: 'Analista', role: 'reviewer' }] })
    )
    await saveTeam(
      project,
      home,
      parseTeamInput({
        name: 'Progetto A',
        scope: 'project',
        enabled: true,
        agents: [{ name: 'Dev', role: 'implementer' }]
      })
    )
    await saveTeam(
      other,
      home,
      parseTeamInput({
        name: 'Progetto B',
        scope: 'project',
        enabled: true,
        agents: [{ name: 'Tester', role: 'implementer' }]
      })
    )

    const list = await listTeams(project, home)
    expect(list.map((team) => `${team.scope}:${team.name}`)).toEqual([
      'project:Progetto A',
      'global:Globale'
    ])
    expect(list.some((team) => team.name === 'Progetto B')).toBe(false)

    const globalOnly = await readRoutingForTeam(project, home, 'global:globale')
    expect(globalOnly.agents.map((agent) => agent.name)).toEqual(['Analista'])
    const projectTeam = await readRoutingForTeam(project, home, 'project:progetto-a')
    expect(projectTeam.agents.map((agent) => agent.name)).toEqual(['Dev'])
    // Without a key the project team wins over the global one.
    const auto = await readRoutingForTeam(project, home)
    expect(auto.agents.map((agent) => agent.name)).toEqual(['Dev'])
  })

  it('aggiorna una squadra senza toccare le altre e la elimina con i suoi .md', async () => {
    root = await mkdtemp(join(tmpdir(), 'charliecode-team-delete-'))
    const project = join(root, 'project')
    const home = join(root, 'home')
    await mkdir(join(project, '.charliecode'), { recursive: true })

    await saveTeam(
      project,
      home,
      parseTeamInput({
        name: 'Prima',
        scope: 'project',
        enabled: true,
        agents: [{ name: 'Analista', role: 'reviewer', instructions: '# Analista' }]
      })
    )
    await saveTeam(
      project,
      home,
      parseTeamInput({
        name: 'Seconda',
        scope: 'project',
        enabled: true,
        agents: [{ name: 'Dev', role: 'implementer', instructions: '# Dev' }]
      })
    )
    // Renaming / editing the first team keeps the second one.
    await saveTeam(
      project,
      home,
      parseTeamInput({
        teamId: 'prima',
        name: 'Prima rinominata',
        scope: 'project',
        enabled: true,
        agents: [{ name: 'Analista', role: 'reviewer', instructions: '# Analista v2' }]
      })
    )
    let teams = await listTeams(project, home)
    expect(teams.map((team) => team.name)).toEqual(['Prima rinominata', 'Seconda'])

    await deleteTeam(project, home, { scope: 'project', id: 'prima' })
    teams = await listTeams(project, home)
    expect(teams.map((team) => team.name)).toEqual(['Seconda'])
    expect(existsSync(join(project, '.charliecode', 'agents', 'analista.md'))).toBe(false)
    expect(existsSync(join(project, '.charliecode', 'agents', 'dev.md'))).toBe(true)
  })

  it('salva, ricarica ed elimina le istruzioni di orchestrazione del team', async () => {
    root = await mkdtemp(join(tmpdir(), 'charliecode-team-brief-'))
    const project = join(root, 'project')
    const home = join(root, 'home')
    await mkdir(join(project, '.charliecode'), { recursive: true })

    await saveTeam(
      project,
      home,
      parseTeamInput({
        teamId: 'studio',
        name: 'Studio',
        scope: 'project',
        enabled: true,
        instructions: '# Come lavora la squadra\n\n1. Analisti\n2. Architetto\n3. Sviluppatori in parallelo',
        agents: [{ name: 'Analista', role: 'reviewer' }]
      })
    )

    const briefPath = join(project, '.charliecode', 'teams', 'studio.md')
    expect(existsSync(briefPath)).toBe(true)
    const teams = await listTeams(project, home)
    expect(teams[0]?.instructionsFile).toBe('teams/studio.md')
    expect(teams[0]?.instructions).toContain('3. Sviluppatori in parallelo')

    const routing = await readRoutingForTeam(project, home, 'project:studio')
    expect(routing.activeTeam?.id).toBe('studio')
    expect(routing.activeTeam?.instructions).toContain('2. Architetto')

    await deleteTeam(project, home, { scope: 'project', id: 'studio' })
    expect(existsSync(briefPath)).toBe(false)
  })

  it('crea il template una volta sola e non sovrascrive le modifiche', async () => {
    root = await mkdtemp(join(tmpdir(), 'charliecode-routing-'))
    const project = join(root, 'project')
    await mkdir(project, { recursive: true })

    const path = await ensureRoutingFile(project, root)
    expect(existsSync(path)).toBe(true)
    expect(await readFile(path, 'utf8')).toBe(ROUTING_TEMPLATE)

    await writeFile(path, 'enabled: true\nroles:\n  reviewer:\n    model: a::b\n')
    await ensureRoutingFile(project, root)
    expect(await readFile(path, 'utf8')).toContain('reviewer')
  })
})
