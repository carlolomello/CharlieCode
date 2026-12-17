import type { PermissionDecision, PermissionRequest } from '../../../engine/types'
import { DiffView } from './DiffView'
import { t } from '../i18n'

interface PermissionModalProps {
  request: PermissionRequest
  onDecide: (decision: PermissionDecision) => void
}

const RISK_LABEL: Record<PermissionRequest['risk'], string> = {
  low: t("rischio basso"),
  medium: t("rischio medio"),
  high: t("rischio alto")
}

export function PermissionModal({ request, onDecide }: PermissionModalProps): React.JSX.Element {
  return (
    <div className="overlay permission-overlay">
      <div className="permission" role="dialog" aria-modal="true">
        <div className="permission-head">
          <span className={`risk-pill ${request.risk}`}>{RISK_LABEL[request.risk]}</span>
          <h2>{request.title}</h2>
        </div>

        {request.agentName && (
          <p className="muted small">
            {t("Subagente:")}{' '}<strong>{request.agentName}</strong>
          </p>
        )}

        <p className="permission-detail">{request.detail}</p>

        {request.command && (
          <pre className="permission-command">
            <span className="prompt">$</span> {request.command}
          </pre>
        )}

        {request.diff && <DiffView diff={request.diff} defaultOpen />}

        <div className="permission-actions">
          <button className="ghost" onClick={() => onDecide('deny')}>
            {t("Nega")}</button>
          <button className="ghost" onClick={() => onDecide('allow-always')}>
            {t("Consenti sempre")}</button>
          <button className="primary" onClick={() => onDecide('allow')}>
            {t("Una volta")}</button>
        </div>
        <p className="permission-foot">
          {t("«Consenti sempre» salva la scelta in")}{' '}<code>config.json</code>{t(": potrai revocarla dalle impostazioni.")}</p>
      </div>
    </div>
  )
}
