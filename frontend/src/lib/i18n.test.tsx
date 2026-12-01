import { afterEach, describe, expect, it } from 'vitest'
import { getLanguage, LANGUAGE_KEY, t } from './i18n'

afterEach(() => localStorage.removeItem(LANGUAGE_KEY))

describe('console language', () => {
  it('uses the saved choice for labels, decisions, forms and server errors', () => {
    localStorage.setItem(LANGUAGE_KEY, 'tr')
    expect(getLanguage()).toBe('tr')
    expect(t('Integrations')).toBe('Entegrasyonlar')
    expect(t('No detection')).toBe('Tespit yok')
    expect(t('Block')).toBe('Engelle')
    expect(t('Directory host')).toBe('Dizin sunucusu')
    expect(t('Invalid username or password.')).toBe('Geçersiz kullanıcı adı veya parola.')
    expect(t('2 worker(s) accepting work.')).toBe('2 işleyici iş kabul ediyor.')
    expect(t('Worker pool name must be between 1 and 100 characters.')).toBe('İşleyici grubu adı 1–100 karakter olmalıdır.')
  })

  it('inserts untrusted values verbatim after translating the template', () => {
    localStorage.setItem(LANGUAGE_KEY, 'tr')
    const filename = '<script>alert(1)</script>&amp;{1}.exe'
    expect(t('Full output for')).toBe('Tam çıktı')
    expect(t('Scan #{0}', filename)).toBe('Tarama #' + filename)
    expect(t('unrecognized-engine-output')).toBe('unrecognized-engine-output')
  })

  it('preserves the English interface and decodes source JSX entities as text', () => {
    localStorage.setItem(LANGUAGE_KEY, 'en')
    expect(t('Scan #{0}', 12)).toBe('Scan #12')
    expect(t('Sources &amp; access')).toBe('Sources & access')
    expect(t('2 worker(s) accepting work.')).toBe('2 worker(s) accepting work.')
  })
})
