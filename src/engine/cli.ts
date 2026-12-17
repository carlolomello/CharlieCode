import { existsSync } from 'node:fs'
import { findModel, loadCatalog } from './catalog'
import { streamChat } from './client'
import {
  CONFIG_FILE,
  CREDENTIALS_FILE,
  loadConfig,
  maskKey,
  resolveApiKey
} from './config'
import { createPlatform } from './platform'
import { detectRouterBaseUrl } from './discovery'
import { formatProbeTable, probeModels } from './probe'
import { describeNetworkError } from './errors'
import type { CharlieCodeConfig, EffortLevel, ModelEntry } from './types'
import { tr } from './i18n'

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR
const paint = (code: number) => (text: string) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text)
const bold = paint(1)
const dim = paint(2)
const green = paint(32)
const yellow = paint(33)
const red = paint(31)
const cyan = paint(36)

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  if (index === -1) return undefined
  return process.argv[index + 1]
}

function has(name: string): boolean {
  return process.argv.includes(name)
}

function positional(after: number): string[] {
  return process.argv.slice(after).filter((arg) => !arg.startsWith('--'))
}

function fail(message: string): never {
  console.error(`${red('✖')} ${message}`)
  process.exit(1)
}

function resolveModel(config: CharlieCodeConfig, models: ModelEntry[]): ModelEntry {
  const explicit = flag('--model')
  if (explicit) {
    const model = findModel(models, explicit)
    if (!model) fail(tr("Modello \"{0}\" non trovato. Usa `pnpm models` per l'elenco.", [explicit]))
    return model
  }
  if (config.defaultModel) {
    const model = findModel(models, config.defaultModel)
    if (model) return model
  }
  const withTools = models.find((model) => model.caps.tools)
  const fallback = withTools ?? models[0]
  if (!fallback) fail(tr("Nessun modello disponibile: controlla il router e le API key (pnpm charliecode:doctor)."))
  return fallback
}

async function commandDoctor(): Promise<void> {
  const platform = createPlatform()
  const { config, path, created } = await loadConfig(platform)

  console.log(bold('\nCharlieCode · doctor'))
  console.log(`${dim('piattaforma')}      ${platform.id}`)
  console.log(`${dim('config dir')}     ${platform.configDir}`)
  console.log(`${dim(tr("config file"))}    ${path}${created ? green(tr(" (creato ora)")) : ''}`)
  console.log(
    `${dim('credentials')}    ${platform.configPath(CREDENTIALS_FILE)}${
      existsSync(platform.configPath(CREDENTIALS_FILE)) ? '' : dim(' (assente)')
    }`
  )

  let problems = 0
  for (const provider of config.providers) {
    const label = `${provider.label} ${dim(`[${provider.id}]`)}`
    if (!provider.enabled) {
      console.log(`\n${label} ${yellow('disabilitato')}`)
      continue
    }

    const key = await resolveApiKey(platform, provider)
    console.log(`\n${label}`)
    console.log(`  ${dim('baseUrl')}     ${provider.baseUrl}`)
    console.log(
      `  ${dim('api key')}     ${
        key.apiKey ? `${green(maskKey(key.apiKey))} ${dim(key.hint)}` : `${yellow('mancante')} ${dim(key.hint)}`
      }`
    )

    try {
      const response = await fetch(`${provider.baseUrl.replace(/\/+$/, '')}/models`, {
        headers: key.apiKey ? { Authorization: `Bearer ${key.apiKey}` } : undefined,
        signal: AbortSignal.timeout(5000)
      })
      console.log(`  ${dim('stato')}       ${green(`raggiungibile (HTTP ${response.status})`)}`)
      if (!response.ok) {
        problems++
        const body = (await response.text().catch(() => '')).slice(0, 160)
        console.log(`  ${dim('risposta')}    ${red(body || response.statusText)}`)
      }
    } catch (error) {
      problems++
      const message = describeNetworkError(error)
      console.log(`  ${dim('stato')}       ${red(tr("non raggiungibile"))}`)
      console.log(`  ${dim('dettaglio')}    ${message}`)
      if (provider.kind === 'router') {
        const detected = await detectRouterBaseUrl(provider)
        if (detected) {
          console.log(
            `  ${dim('rilevato')}     ${green(detected)} ${dim(`→ aggiorna "baseUrl" in ${platform.configPath(CONFIG_FILE)}`)}`
          )
        } else {
          console.log(
            tr("  {0} avvia il router oppure imposta CHARLIECODE_BASE_URL", [dim('suggerimento')])
          )
        }
      }
    }
  }

  console.log('')
  if (problems > 0) {
    console.log(yellow(`⚠ ${problems} problema/i da risolvere.`))
    console.log(
      dim(
        tr("  1. avvia il router (es. FreeLLMAPI su http://localhost:3001)\n") +
          tr("  2. aggiungi la unified key:  export FREELLMAPI_KEY=freellmapi-...\n") +
          tr("     oppure scrivila in {0}:\n", [platform.configPath(CREDENTIALS_FILE)]) +
          `     { "freellmapi": { "apiKey": "freellmapi-..." } }`
      )
    )
  } else {
    console.log(green(tr("✔ tutto pronto.")))
  }
}

async function commandModels(): Promise<void> {
  const platform = createPlatform()
  const { config } = await loadConfig(platform)
  const { models, errors } = await loadCatalog(platform, config)

  for (const error of errors) {
    console.error(`${red('✖')} ${error.providerLabel}: ${error.message}`)
  }

  if (has('--json')) {
    console.log(JSON.stringify({ models, errors }, null, 2))
    return
  }

  if (models.length === 0) {
    fail('Catalog vuoto. Esegui `pnpm charliecode:doctor`.')
  }

  const limit = has('--all') ? models.length : 40
  console.log(bold(tr("\n{0} modelli chat (mostro {1})\n", [models.length, Math.min(limit, models.length)])))
  console.log(dim('MODELLO'.padEnd(52) + 'TOOLS  VISION  CONTEXT'))

  for (const model of models.slice(0, limit)) {
    const tools = model.caps.tools ? green(tr("sì   ")) : yellow('?    ')
    const vision = model.caps.vision ? cyan(tr("sì    ")) : dim(tr("no    "))
    const context = `${Math.round(model.caps.contextWindow / 1024)}k`
    const label = model.key.length > 50 ? `${model.key.slice(0, 49)}…` : model.key
    console.log(`${label.padEnd(52)}${tools}  ${vision}  ${context}`)
  }

  console.log(
    dim(
      `\n${models.length > limit ? tr("…{0} altri con --all\n", [models.length - limit]) : ''}` +
        tr("I caps sono euristiche finché non esegui `pnpm probe`.\n") +
        tr("Imposta il default con: --model <chiave> oppure in {0}", [platform.configPath(CONFIG_FILE)])
    )
  )
}

async function commandSmoke(): Promise<void> {
  const platform = createPlatform()
  const { config } = await loadConfig(platform)
  const { models, errors } = await loadCatalog(platform, config)

  for (const error of errors) console.error(dim(`${yellow('!')} ${error.providerLabel}: ${error.message}`))

  const model = resolveModel(config, models)
  const prompt = positional(2).join(' ').trim() || tr("Rispondi in una sola frase: sono operativo.")
  const effort = (flag('--effort') as EffortLevel | undefined) ?? config.effort

  console.log(`${dim('modello')} ${bold(model.key)}  ${dim('effort')} ${effort}\n`)

  let anyText = false
  for await (const event of streamChat(
    {
      modelKey: model.key,
      messages: [{ role: 'user', content: prompt }],
      maxOutputTokens: Number(flag('--max-tokens') ?? 1024),
      effort
    },
    { platform, config, models }
  )) {
    if (event.type === 'delta') {
      anyText = true
      process.stdout.write(event.text)
    }
    if (event.type === 'start') {
      console.log(dim(`[${event.label}${event.fallbackFrom ? ` ← fallback da ${event.fallbackFrom}` : ''}]`))
    }
    if (event.type === 'done') {
      const usage = event.usage
      console.log(
        dim(
          `\n\n${event.modelKey} · ttft ${event.ttftMs}ms · total ${event.ms}ms` +
            (usage?.outputTokens ? ` · ${usage.outputTokens} token out` : '')
        )
      )
    }
    if (event.type === 'error') {
      console.error(`\n${red('✖')} ${event.message}`)
      process.exitCode = 1
    }
  }

  if (!anyText && process.exitCode !== 1) {
    console.error(yellow(tr("\n⚠ nessun testo ricevuto dal modello.")))
    process.exitCode = 1
  }
}

async function commandProbe(): Promise<void> {
  const platform = createPlatform()
  const { config } = await loadConfig(platform)
  const { models, errors } = await loadCatalog(platform, config)
  for (const error of errors) console.error(dim(`${yellow('!')} ${error.providerLabel}: ${error.message}`))

  if (models.length === 0) fail('Catalog vuoto. Esegui `pnpm charliecode:doctor`.')

  const limit = Number(flag('--limit') ?? 8)
  const modelKeys = flag('--model') ? [flag('--model') as string] : undefined

  console.log(bold(tr("\nProbe di {0} modelli…\n", [modelKeys?.length ?? Math.min(limit, models.length)])))

  const results = await probeModels(platform, config, models, {
    limit,
    modelKeys,
    saveOverrides: has('--save'),
    onProgress: (result, index, total) => {
      const status = result.ok ? (result.tools ? green('tools') : yellow('no-tools')) : red('errore')
      process.stdout.write(`\r${dim(`[${index + 1}/${total}]`)} ${result.modelKey.padEnd(48)} ${status}   `)
    }
  })

  process.stdout.write('\r'.padEnd(1) + ' '.repeat(90) + '\r')
  console.log(formatProbeTable(results))
  console.log(
    dim(
      `\nReport: ${platform.configPath('probe-report.json')}` +
        (has('--save') ? `\nOverride salvati in ${platform.configPath(CONFIG_FILE)}` : tr("\nUsa --save per salvare i caps in config"))
    )
  )
}

function printHelp(): void {
  console.log(tr("\n{0} · engine CLI (Phase 0)\n\n{1}\n  doctor                 stato config, key e raggiungibilità provider\n  models [--all|--json]  elenco modelli dal catalog\n  smoke [prompt] [--model chiave] [--effort none|low|high|max]\n                         streaming di prova end-to-end\n  probe [--limit N] [--model chiave] [--save]\n                         matrice capacità reali (tool calling) dei modelli\n\n{2}\n  CHARLIECODE_CONFIG_DIR     cambia la cartella config (default ~/.charliecode)\n  FREELLMAPI_KEY         unified key di FreeLLMAPI\n  CHARLIECODE_API_KEY        key valida per qualsiasi provider\n", [bold('CharlieCode'), bold('Comandi'), bold('Ambiente')]))
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'help'
  switch (command) {
    case 'doctor':
      await commandDoctor()
      break
    case 'models':
      await commandModels()
      break
    case 'smoke':
      await commandSmoke()
      break
    case 'probe':
      await commandProbe()
      break
    case 'help':
    case '--help':
    case '-h':
      printHelp()
      break
    default:
      fail(tr("Comando sconosciuto: {0}", [command]))
  }
}

main().catch((error: unknown) => {
  console.error(red(error instanceof Error ? error.stack ?? error.message : String(error)))
  process.exit(1)
})
