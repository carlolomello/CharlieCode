import { isIP } from 'node:net'

export function hasShellOperator(command: string): boolean {
  let quote: "'" | '"' | null = null

  for (let index = 0; index < command.length; index++) {
    const char = command[index]!

    if (quote === "'") {
      if (char === "'") quote = null
      continue
    }

    if (quote === '"') {
      if (char === '\\') {
        index++
        continue
      }
      if (char === '"') {
        quote = null
        continue
      }
      // Command substitution still runs inside double quotes.
      if (char === '`' || (char === '$' && command[index + 1] === '(')) return true
      continue
    }

    if (char === "'" || char === '"') {
      quote = char
      continue
    }
    if (char === '\\') {
      index++
      continue
    }
    if (';&|<>`'.includes(char)) return true
    if (char === '$' && command[index + 1] === '(') return true
    if (char === '\n' || char === '\r') return true
  }

  return false
}


export function matchesApprovedCommand(command: string, prefixes: string[]): boolean {
  const trimmed = command.trim()
  if (!trimmed || hasShellOperator(trimmed)) return false

  return prefixes.some((raw) => {
    const prefix = raw.trim()
    if (!prefix || !trimmed.startsWith(prefix)) return false
    const next = trimmed[prefix.length]
    return next === undefined || /\s/.test(next)
  })
}


const RISKY_REGEX = /(\([^)]*[+*][^)]*\)[+*])|(\[[^\]]*\][+*][+*])/

export function isRiskyRegex(pattern: string): boolean {
  return pattern.length > 500 || RISKY_REGEX.test(pattern)
}


export function isPrivateAddress(address: string): boolean {
  const value = address.trim().toLowerCase()
  const version = isIP(value)
  if (version === 4) {
    const parts = value.split('.').map(Number)
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return true
    const [a, b] = parts as [number, number, number, number]
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    )
  }
  if (version === 6) {
    if (value === '::' || value === '::1') return true
    if (value.startsWith('fc') || value.startsWith('fd')) return true
    if (/^fe[89ab]/.test(value)) return true
    if (value.startsWith('::ffff:')) return isPrivateAddress(value.slice(7))
    return false
  }
  return true
}

