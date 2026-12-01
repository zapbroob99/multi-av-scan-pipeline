import { useState } from 'react'
import { getLanguage, setLanguage, t, type Language } from '../lib/i18n'
import { Dialog } from './ui/dialog'
import { Button } from './ui/button'
import { Languages } from 'lucide-react'

export function LanguageSelect() {
  const language = getLanguage()
  const [next, setNext] = useState<Language | null>(null)
  const [error, setError] = useState(false)
  return <>
    <label className="language-select" title={language === 'tr' ? 'Dil · Türkçe' : 'Language · English'}>
      <Languages size={17} aria-hidden="true" />
      <select aria-label={language === 'tr' ? 'Dil seçimi' : 'Language selection'} value={language}
        onChange={event => setNext(event.target.value as Language)}>
        <option value="tr">Türkçe</option><option value="en">English</option>
      </select>
    </label>
    <Dialog open={next !== null} onOpenChange={open => { if (!open) setNext(null) }}
      title={language === 'tr' ? 'Arayüz dili değiştirilsin mi?' : 'Change interface language?'}
      description={language === 'tr' ? 'Sayfa yeniden yüklenecek. Kaydedilmemiş form bilgilerini önce kaydedin.' : 'The page will reload. Save any unfinished forms first.'}>
      {error && <p role="alert">{language === 'tr' ? 'Dil tercihi kaydedilemedi. Tarayıcı depolama iznini kontrol edin.' : 'Could not save language preference. Check browser storage permissions.'}</p>}
      <div className="report-actions"><Button variant="secondary" onClick={() => setNext(null)}>{t('Cancel')}</Button>
        <Button onClick={() => { if (next) { try { setLanguage(next) } catch { setError(true) } } }}>{t('Confirm')}</Button></div>
    </Dialog>
  </>
}
