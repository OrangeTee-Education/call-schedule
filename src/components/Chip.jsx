// A request tag such as "PD call". Red and dashed with a clock while pending, whatever was asked for.
// Once approved it's solid with a check: green for call, purple for no call, since they mean opposite things,
// and blue for vacation (#73).
// The icon, the words and the hidden text say the same thing, so it never depends on colour alone.
const LABEL = { call: 'call', no_call: 'no call', vacation: 'vacation' }

export function StatusChip({ status, type, request, children }) {
  const pending = status !== 'approved'
  return (
    <span className={(pending ? 'chip pending' : `chip approved ${type ?? ''}`) + (request ? ' opens' : '')} data-request={request}>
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

// `opens` marks a tag that opens its request when clicked on the calendar (#44): to decide it, or to overrule it.
export function RequestChip({ request, initials, opens = false }) {
  return (
    <StatusChip status={request.status} type={request.type} request={opens ? request.id : undefined}>
      <span>{initials} <span className="what">{request.type === 'vacation' ? <Words full="vacation" brief="vac" /> : LABEL[request.type]}</span></span>
    </StatusChip>
  )
}

// Words in a day's box, and what a phone shows in their place, where a box is about 50 px wide (#11). Everywhere else,
// the day's sheet on a phone included, it's the full words. styles.css picks.
export const Words = ({ full, brief }) => <><span className="full">{full}</span><span className="brief">{brief}</span></>

export const typeLabel = (t) => LABEL[t]

export const STATUS_TEXT = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Denied',
  withdrawn: 'Withdrawn',
  withdrawal_pending: 'Withdrawal pending',
  taken_back: 'Taken back', // days of an approved vacation, by a scheduler (#54)
}
