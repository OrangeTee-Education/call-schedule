// A request tag such as "PD call". Red and dashed with a clock while pending; green and solid with a check once approved.
// The icon and the hidden text carry the status too, so it never depends on colour alone.
const LABEL = { call: 'call', no_call: 'no call', vacation: 'vacation' }

export function StatusChip({ status, children }) {
  const pending = status !== 'approved'
  return (
    <span className={pending ? 'chip pending' : 'chip approved'}>
      {pending ? (
        <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
          <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M6 3.6V6l1.6 1.1" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      ) : (
        <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.4 6.3l2.3 2.3 4.9-5.1" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {children}
      <span className="sr">{pending ? ' (pending)' : ' (approved)'}</span>
    </span>
  )
}

export function RequestChip({ request, initials }) {
  return <StatusChip status={request.status}>{initials} {LABEL[request.type]}</StatusChip>
}

export const typeLabel = (t) => LABEL[t]

export const STATUS_TEXT = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Denied',
  withdrawn: 'Withdrawn',
  withdrawal_pending: 'Withdrawal pending',
}
