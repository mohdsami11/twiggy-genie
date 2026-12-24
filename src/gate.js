// The model cannot place an order by itself: only the user's own "yes" messages arm it.
const YES = /^\s*(yes|yeah|yep|y|confirm(ed)?|go ahead|(yes,? )?place (it|the order)|haan( ji)?)[\s.!]*$/i;
export function startTurn(session, message) {
  const p = session.pending;
  session.pending = p && YES.test(message) ? { ...p, yeses: p.yeses + 1 } : null;
}
export function previewed(session, data) {
  session.pending = { id: data.confirmation_id, highValue: data.needs_second_yes, yeses: 0 };
}
export function approve(session) {
  const p = session.pending;
  if (!p || p.yeses < (p.highValue ? 2 : 1)) return null;
  return { confirmation_id: p.id, high_value_confirmed: p.highValue };
}
