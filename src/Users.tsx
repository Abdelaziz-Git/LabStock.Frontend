import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ApiError, listUsers, mutateUsers, passwordValid } from './api'
import type { CreateAccount, ManagedUser, User, UsersPage } from './api'

type Props = {
  user: User
  onAuthFailure: (error: ApiError, allowRefresh?: boolean) => Promise<User | null>
  onBusyChange: (busy: boolean) => void
  onPendingChangesChange: (pending: boolean) => void
  onSelfDeactivated: () => void
  onSelfDeactivationUncertain: () => void
}
type Action = { kind: 'create' } | { kind: 'status' | 'reset'; target: ManagedUser }
type AccountField = 'first_name' | 'last_name' | 'email' | 'phone_number' | 'password' | 'confirmation'
const pageSize = 10

function errorText(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Une erreur inattendue est survenue.'
  if (error.code === 'api_configuration') return 'La configuration de l’adresse API est invalide.'
  if (error.status === 0) return 'Impossible de joindre le serveur. Vérifiez le réseau, HTTPS et CORS.'
  if (error.code === 'email_already_exists') return 'Cette adresse e-mail est déjà utilisée.'
  if (error.code === 'last_active_admin') return 'Au moins un administrateur actif doit rester.'
  if (error.code === 'no_valid_role') return 'Ce compte ne possède aucun rôle valide et ne peut pas être réactivé.'
  if (error.code === 'self_password_reset') return 'Utilisez le changement personnel pour votre propre mot de passe.'
  if (error.code === 'invalid_temporary_password') return 'Le mot de passe temporaire ne respecte pas la politique du serveur.'
  if (error.status === 401) return 'Session expirée ou révoquée. Reconnectez-vous.'
  if (error.status === 403) return 'Accès refusé par le serveur. Vos droits ont peut-être changé.'
  if (error.status === 404) return 'Ce compte n’existe plus. Actualisez la liste.'
  if (error.status === 400) return 'La demande a été refusée. Vérifiez les données saisies ou le jeton CSRF.'
  if (error.status === 409) return 'La demande est en conflit avec l’état actuel du compte. Actualisez la liste.'
  return `La demande a été refusée ou le serveur est indisponible (${error.status}).`
}

function Modal({ title, children, busy, onClose, returnFocus }: {
  title: string; children: ReactNode; busy: boolean; onClose: () => void; returnFocus: { current: HTMLElement | null }
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const returnTarget = returnFocus.current
    const dialog = ref.current
    dialog?.showModal()
    const initialFocus = dialog?.querySelector<HTMLElement>('[autofocus]') ?? dialog?.querySelector<HTMLElement>('input, select, button')
    initialFocus?.focus()
    return () => {
      window.setTimeout(() => {
        if (returnTarget?.isConnected && !returnTarget.matches(':disabled')) returnTarget.focus()
        else document.getElementById('users-title')?.focus()
      }, 0)
    }
  }, [returnFocus])
  return <dialog ref={ref} aria-labelledby="dialog-title"
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!busy) onClose()
      }
    }}
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <h2 id="dialog-title">{title}</h2>{children}
  </dialog>
}

function PasswordFields({ password, setPassword, confirmation, setConfirmation, busy, label, validationField, errorId }: {
  password: string; setPassword: (value: string) => void; confirmation: string
  setConfirmation: (value: string) => void; busy: boolean; label: string
  validationField?: AccountField; errorId: string
}) {
  const [visible, setVisible] = useState(false)
  return <>
    <label htmlFor="account-password">{label} (obligatoire)</label>
    <input id="account-password" type={visible ? 'text' : 'password'} autoComplete="new-password" value={password} disabled={busy} onChange={e => setPassword(e.target.value)} required
      aria-invalid={validationField === 'password' || undefined} aria-describedby={`account-password-help${validationField === 'password' ? ` ${errorId}` : ''}`} />
    <button className="quiet password-toggle" type="button" disabled={busy} aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? 'Masquer les mots de passe' : 'Afficher les mots de passe'}</button>
    <label htmlFor="account-confirmation">Confirmer le mot de passe (obligatoire)</label>
    <input id="account-confirmation" type={visible ? 'text' : 'password'} autoComplete="new-password" value={confirmation} disabled={busy} onChange={e => setConfirmation(e.target.value)} required
      aria-invalid={validationField === 'confirmation' || undefined} aria-describedby={`account-password-help${validationField === 'confirmation' ? ` ${errorId}` : ''}`} />
    <p id="account-password-help" className="field-help">Au moins 8 caractères, pas uniquement des espaces, et au plus 72 octets UTF-8.</p>
  </>
}

function CreateForm({ busy, error, onSubmit, onClose, onDirtyChange }: {
  busy: boolean; error: string; onSubmit: (account: CreateAccount) => void; onClose: () => void
  onDirtyChange: (dirty: boolean) => void
}) {
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [role, setRole] = useState<'Admin' | 'User'>('User')
  const [validation, setValidation] = useState<{ field: AccountField; message: string } | null>(null)
  useEffect(() => {
    onDirtyChange(Boolean(first || last || email || phone || password || confirmation || role !== 'User'))
    return () => onDirtyChange(false)
  }, [confirmation, email, first, last, onDirtyChange, password, phone, role])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!first.trim() || first.length > 100) { setValidation({ field: 'first_name', message: 'Le prénom est obligatoire et limité à 100 caractères.' }); return }
    if (!last.trim() || last.length > 100) { setValidation({ field: 'last_name', message: 'Le nom est obligatoire et limité à 100 caractères.' }); return }
    if (!/^[^@\s]+@[^@\s]+$/.test(email) || email.length > 255) { setValidation({ field: 'email', message: 'Saisissez une adresse e-mail valide, sans espaces périphériques (255 caractères maximum).' }); return }
    if (phone && (!phone.trim() || phone.length > 20)) { setValidation({ field: 'phone_number', message: 'Le téléphone facultatif doit être non vide et limité à 20 caractères.' }); return }
    if (!passwordValid(password)) { setValidation({ field: 'password', message: 'Le mot de passe initial ne respecte pas la politique indiquée.' }); return }
    if (password !== confirmation) { setValidation({ field: 'confirmation', message: 'La confirmation du mot de passe ne correspond pas.' }); return }
    setValidation(null)
    onSubmit({ first_name: first, last_name: last, email, phone_number: phone || null, password, role })
  }
  return <form onSubmit={submit} noValidate>
    {(validation || error) && <p className="error" id="create-account-error" role="alert">{validation?.message || error}</p>}
    <label htmlFor="first-name">Prénom (obligatoire)</label><input id="first-name" value={first} maxLength={100} disabled={busy} onChange={e => setFirst(e.target.value)} required aria-invalid={validation?.field === 'first_name' || undefined} aria-describedby={validation?.field === 'first_name' ? 'create-account-error' : undefined} />
    <label htmlFor="last-name">Nom (obligatoire)</label><input id="last-name" value={last} maxLength={100} disabled={busy} onChange={e => setLast(e.target.value)} required aria-invalid={validation?.field === 'last_name' || undefined} aria-describedby={validation?.field === 'last_name' ? 'create-account-error' : undefined} />
    <label htmlFor="account-email">Adresse e-mail (obligatoire)</label><input id="account-email" type="email" autoComplete="off" value={email} maxLength={255} disabled={busy} onChange={e => setEmail(e.target.value)} required aria-invalid={validation?.field === 'email' || undefined} aria-describedby={validation?.field === 'email' ? 'create-account-error' : undefined} />
    <label htmlFor="phone">Téléphone (facultatif)</label><input id="phone" type="tel" value={phone} maxLength={20} disabled={busy} onChange={e => setPhone(e.target.value)} aria-invalid={validation?.field === 'phone_number' || undefined} aria-describedby={validation?.field === 'phone_number' ? 'create-account-error' : undefined} />
    <label htmlFor="account-role">Rôle initial (obligatoire)</label><select id="account-role" value={role} disabled={busy} onChange={e => setRole(e.target.value === 'Admin' ? 'Admin' : 'User')}><option value="User">Utilisateur</option><option value="Admin">Administrateur</option></select>
    <PasswordFields password={password} setPassword={setPassword} confirmation={confirmation} setConfirmation={setConfirmation} busy={busy} label="Mot de passe initial" validationField={validation?.field} errorId="create-account-error" />
    <p>Transmettez le mot de passe initial à l’utilisateur par un canal sécurisé distinct.</p>
    <div className="actions"><button disabled={busy}>{busy ? 'Création en cours…' : 'Créer le compte'}</button><button type="button" className="quiet" disabled={busy} onClick={onClose}>Annuler</button></div>
  </form>
}

function ResetForm({ target, busy, error, onSubmit, onClose, onDirtyChange }: {
  target: ManagedUser; busy: boolean; error: string; onSubmit: (password: string) => void; onClose: () => void
  onDirtyChange: (dirty: boolean) => void
}) {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [validation, setValidation] = useState<{ field: AccountField; message: string } | null>(null)
  useEffect(() => {
    onDirtyChange(Boolean(password || confirmation))
    return () => onDirtyChange(false)
  }, [confirmation, onDirtyChange, password])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!passwordValid(password)) { setValidation({ field: 'password', message: 'Le mot de passe temporaire ne respecte pas la politique indiquée.' }); return }
    if (password !== confirmation) { setValidation({ field: 'confirmation', message: 'La confirmation du mot de passe ne correspond pas.' }); return }
    setValidation(null)
    onSubmit(password)
  }
  return <form onSubmit={submit} noValidate>
    {(validation || error) && <p className="error" id="reset-password-error" role="alert">{validation?.message || error}</p>}
    <p>Les sessions de {target.full_name} seront révoquées. Ce compte devra changer le mot de passe temporaire à sa prochaine connexion. Un compte inactif reste inactif.</p>
    <p>Transmettez le mot de passe par un canal sécurisé distinct.</p>
    <PasswordFields password={password} setPassword={setPassword} confirmation={confirmation} setConfirmation={setConfirmation} busy={busy} label="Mot de passe temporaire" validationField={validation?.field} errorId="reset-password-error" />
    <div className="actions"><button className="danger" disabled={busy}>{busy ? 'Réinitialisation en cours…' : 'Confirmer la réinitialisation'}</button><button type="button" className="quiet" disabled={busy} onClick={onClose}>Annuler</button></div>
  </form>
}

export default function Users({ user, onAuthFailure, onBusyChange, onPendingChangesChange, onSelfDeactivated, onSelfDeactivationUncertain }: Props) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<UsersPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [action, setAction] = useState<Action | null>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [actionDraftPending, setActionDraftPending] = useState(false)
  const [reload, setReload] = useState(0)
  const sequence = useRef(0)
  const busyRef = useRef(false)
  const mounted = useRef(true)

  useEffect(() => {
    onPendingChangesChange(uncertain || actionDraftPending)
    return () => onPendingChangesChange(false)
  }, [actionDraftPending, onPendingChangesChange, uncertain])

  useEffect(() => {
    mounted.current = true
    const revision = sequence
    const alive = mounted
    const id = ++sequence.current
    async function load() {
      try {
        let response: UsersPage
        try {
          response = await listUsers(page, pageSize, search)
        } catch (e) {
          if (sequence.current !== id) return
          if (!(e instanceof ApiError) || (e.status !== 401 && e.status !== 403)) throw e
          const current = await onAuthFailure(e)
          if (e.status !== 401 || !current || current.id !== user.id || current.role !== 'Admin' || current.password_change_required) throw e
          try { response = await listUsers(page, pageSize, search) }
          catch (retry) {
            if (retry instanceof ApiError && (retry.status === 401 || retry.status === 403)) await onAuthFailure(retry, false)
            throw retry
          }
        }
        if (sequence.current === id) { setResult(response); setError(''); setUncertain(false) }
      } catch (e) {
        if (sequence.current === id) { setResult(null); setError(errorText(e)) }
      } finally {
        if (sequence.current === id) setLoading(false)
      }
    }
    void load()
    return () => { revision.current++; alive.current = false }
  }, [page, search, reload, user.id, onAuthFailure])

  function refresh() {
    sequence.current++
    setLoading(true); setResult(null); setReload(value => value + 1)
  }
  function changeSearch(value: string) {
    sequence.current++; setResult(null); setLoading(true); setSearch(value); setPage(1)
  }
  function changePage(value: number) {
    sequence.current++; setResult(null); setLoading(true); setPage(value)
  }
  function close() {
    if (busyRef.current) return
    if (actionDraftPending && !window.confirm('Abandonner les données non enregistrées de ce formulaire ?')) return
    setAction(null)
    setActionError('')
    setActionDraftPending(false)
  }

  async function submit(path: string, body?: CreateAccount | { temporary_password: string }, selfDeactivation = false) {
    if (busyRef.current || uncertain || user.role !== 'Admin') return
    sequence.current++; setLoading(false)
    busyRef.current = true; onBusyChange(true); setBusy(true); setActionError(''); setError(''); setNotice('')
    try {
      await mutateUsers(user.id, path, body)
      if (!mounted.current) return
      setAction(null)
      if (selfDeactivation) { onSelfDeactivated(); return }
      setNotice(path === '' ? 'Compte créé. Transmettez le mot de passe par un canal sécurisé.' : path.endsWith('reset-password') ? 'Mot de passe réinitialisé ; l’utilisateur devra le changer après connexion.' : 'État du compte mis à jour.')
      refresh()
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) await onAuthFailure(e)
      if (!mounted.current) return
      if (!(e instanceof ApiError) || (e.status === 0 && e.code !== 'api_configuration') || e.status >= 500) {
        setAction(null); setUncertain(true); setError('Résultat inconnu : la demande a peut-être été exécutée. Vérifiez la liste avant toute nouvelle tentative ; pour une réinitialisation, la liste ne confirme pas le mot de passe.')
        if (selfDeactivation) onSelfDeactivationUncertain()
      } else setActionError(errorText(e))
    } finally { busyRef.current = false; onBusyChange(false); if (mounted.current) setBusy(false) }
  }

  return <section>
    <span className="eyebrow">ORGANISATION</span><h1 id="users-title" tabIndex={-1}>Utilisateurs</h1>
    <p>Gestion des comptes du laboratoire.</p>
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <div className="users-toolbar"><div><label htmlFor="user-search">Rechercher par nom ou e-mail</label><input id="user-search" value={search} maxLength={100} disabled={busy} onChange={e => changeSearch(e.target.value)} /></div><button disabled={busy || uncertain || loading} onClick={event => { returnFocus.current = event.currentTarget; setActionError(''); setActionDraftPending(false); setAction({ kind: 'create' }) }}>Ajouter un utilisateur</button><button className="quiet" disabled={busy || loading} onClick={refresh}>Actualiser la liste</button></div>
    {uncertain && <div className="recovery"><p>Vérifiez la liste avant de reprendre les modifications.</p><button className="quiet" disabled={loading || busy} onClick={refresh}>Vérifier la liste</button></div>}
    {loading && <p role="status">Chargement des utilisateurs…</p>}
    {!loading && !result && <button className="quiet" onClick={refresh}>Réessayer</button>}
    {result && <>{result.items.length === 0 ? <p>Aucun utilisateur trouvé.</p> : <div className="users-list">{result.items.map(account => <article className="panel user-card" key={account.user_id}>
      <div><h2>{account.full_name}</h2><p>{account.email}</p><p>Rôle(s) : {account.roles.length ? account.roles.join(', ') : 'Aucun'} · {account.is_active ? 'Actif' : 'Inactif'}</p></div>
      <div className="actions"><button className={account.is_active ? 'danger' : 'quiet'} disabled={busy || uncertain} onClick={event => { returnFocus.current = event.currentTarget; setActionError(''); setActionDraftPending(false); setAction({ kind: 'status', target: account }) }}>{account.is_active ? 'Désactiver' : 'Activer'} <span className="visually-hidden">{account.full_name}</span></button>
      {account.user_id !== user.id && <button className="danger" disabled={busy || uncertain} onClick={event => { returnFocus.current = event.currentTarget; setActionError(''); setActionDraftPending(false); setAction({ kind: 'reset', target: account }) }}>Réinitialiser le mot de passe <span className="visually-hidden">de {account.full_name}</span></button>}</div>
    </article>)}</div>}
      <div className="pagination"><button className="quiet" disabled={busy || page <= 1} onClick={() => changePage(page - 1)}>Précédent</button><span>Page {result.page_number} · {result.total_count} résultat(s)</span><button className="quiet" disabled={busy || page * pageSize >= result.total_count} onClick={() => changePage(page + 1)}>Suivant</button></div></>}
    {action && <Modal title={action.kind === 'create' ? 'Créer un utilisateur' : action.kind === 'reset' ? 'Réinitialiser le mot de passe' : action.target.is_active ? 'Confirmer la désactivation' : 'Confirmer l’activation'} busy={busy} onClose={close} returnFocus={returnFocus}>
      {action.kind === 'create' ? <CreateForm busy={busy} error={actionError} onClose={close} onDirtyChange={setActionDraftPending} onSubmit={account => void submit('', account)} /> :
        action.kind === 'reset' ? <ResetForm target={action.target} busy={busy} error={actionError} onClose={close} onDirtyChange={setActionDraftPending} onSubmit={password => { if (action.target.user_id !== user.id) void submit(`${encodeURIComponent(action.target.user_id)}/reset-password`, { temporary_password: password }) }} /> :
          <div>{actionError && <p className="error" role="alert">{actionError}</p>}<p>{action.target.is_active ? `Désactiver ${action.target.full_name} ? Ses sessions seront immédiatement révoquées.` : `Réactiver ${action.target.full_name} ? Ses anciennes sessions restent révoquées.`}</p><div className="actions"><button className={action.target.is_active ? 'danger' : ''} disabled={busy} onClick={() => void submit(`${encodeURIComponent(action.target.user_id)}/${action.target.is_active ? 'deactivate' : 'activate'}`, undefined, action.target.is_active && action.target.user_id === user.id)}>{busy ? 'En cours…' : action.target.is_active ? 'Confirmer la désactivation' : 'Confirmer l’activation'}</button><button className="quiet" disabled={busy} onClick={close}>Annuler</button></div></div>}
    </Modal>}
  </section>
}
