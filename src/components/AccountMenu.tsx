import { useEffect, useRef, useState } from 'react'
import type { User } from '../services/api'

type Props = {
  user: User
  busy: boolean
  onChangePassword: () => void
  onLogout: () => void
}

const initialsOf = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase()).join('') || '?'

export default function AccountMenu({ user, busy, onChangePassword, onLogout }: Props) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const roleLabel = user.role === 'Admin' ? 'Administrateur' : 'Utilisateur'

  useEffect(() => {
    if (!open) return
    const closeOnOutside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('mousedown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  return <div className="account" ref={root}>
    <button
      ref={trigger}
      type="button"
      className="account-trigger"
      aria-haspopup="true"
      aria-expanded={open}
      aria-controls="account-menu"
      aria-label={`Menu du compte de ${user.name}`}
      onClick={() => setOpen(value => !value)}
    >
      <span className="account-avatar" aria-hidden="true">{initialsOf(user.name)}</span>
      <span className="account-info">
        <span className="account-name">{user.name}</span>
        <small className="account-role">{roleLabel}</small>
      </span>
      <svg className="account-chevron" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {open && <div id="account-menu" className="account-menu" role="group" aria-label="Compte">
      <div className="account-menu-header">
        <span className="account-avatar account-avatar-lg" aria-hidden="true">{initialsOf(user.name)}</span>
        <div className="account-menu-identity">
          <strong>{user.name}</strong>
          <span>{user.email}</span>
          <span className="account-badge">{roleLabel}</span>
        </div>
      </div>
      <div className="account-menu-actions">
        <button type="button" className="account-menu-item" disabled={busy} onClick={() => { setOpen(false); onChangePassword() }}>
          <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4" /></svg>
          Changer mon mot de passe
        </button>
        <button type="button" className="account-menu-item is-danger" disabled={busy} onClick={() => { setOpen(false); onLogout() }}>
          <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></svg>
          Se déconnecter
        </button>
      </div>
    </div>}
  </div>
}
