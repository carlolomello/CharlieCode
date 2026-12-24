import { useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import { t } from '../i18n'

interface QrCodeProps {
  /** Text encoded in the QR: the pairing link. */
  value: string
  size?: number
}

/**
 * The QR is drawn locally as a data URL. The pairing link already points to
 * the relay and contains the one-time code, so it never has to pass through a
 * third-party image service.
 */
export function QrCode({ value, size = 190 }: QrCodeProps): React.JSX.Element {
  const [src, setSrc] = useState('')

  useEffect(() => {
    if (!value) {
      setSrc('')
      return
    }
    try {
      const qr = qrcode(0, 'M')
      qr.addData(value)
      qr.make()
      setSrc(qr.createDataURL(6, 4))
    } catch {
      setSrc('')
    }
  }, [value])

  if (!src) return <div className="remote-qr-missing">{t('Codice QR non disponibile.')}</div>
  return <img className="remote-qr" src={src} width={size} height={size} alt={value} />
}
