import turkish from './tr.json'
import serverPatterns from './tr-patterns.json'

export type Language = 'en' | 'tr'
export const LANGUAGE_KEY = 'masp-console-language'
export function numberLocale(): string { return getLanguage() === 'tr' ? 'tr-TR' : 'en-US' }

export function getLanguage(): Language {
  try {
    const stored = localStorage.getItem(LANGUAGE_KEY)
    if (stored === 'tr' || stored === 'en') return stored
  } catch { /* Restricted storage uses the browser preference. */ }
  return navigator.language.toLowerCase().startsWith('tr') ? 'tr' : 'en'
}

const messages: Record<string, string> = turkish
const entities: Record<string, string> = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>' }
const patterns = Object.entries(serverPatterns).map(([english, translation]) => {
  const indices = Array.from(english.matchAll(/\{(\d+)\}/g), match => Number(match[1]))
  const escaped = english.split(/\{\d+\}/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([\\s\\S]{0,4096}?)')
  return { expression: new RegExp('^' + escaped + '$'), indices, translation }
})

/** Translate application-authored text. Never apply this to sample or user content. */
export function t(value: string | number | null | undefined, ...values: unknown[]): string {
  const english = value == null ? '' : String(value)
  let template = getLanguage() === 'tr' ? messages[english] ?? english : english
  if (getLanguage() === 'tr' && !values.length && !messages[english] && english.length <= 8192) {
    for (const pattern of patterns) {
      const match = pattern.expression.exec(english)
      if (match) {
        template = pattern.translation
        values = []
        pattern.indices.forEach((index, position) => { values[index] = messages[match[position + 1]] ?? match[position + 1] })
        break
      }
    }
  }
  return template.replace(/&(?:amp|apos|quot|lt|gt);/g, entity => entities[entity.slice(1, -1)])
    .replace(/\{(\d+)\}/g, (_, index: string) => String(values[Number(index)] ?? ''))
}

export function setLanguage(language: Language): void {
  localStorage.setItem(LANGUAGE_KEY, language)
  window.location.reload()
}

document.documentElement.lang = getLanguage()
