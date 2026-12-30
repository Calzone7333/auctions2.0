/**
 * Compares our orders with Razorpay's own record, for the current mode only: finds payments whose webhook never arrived,
 * and refunds made on the Dashboard. By default it only reports. With apply it uses the same transactions as the webhook,
 * so running it twice, or together with a webhook, changes nothing twice.
 *
 * @returns { mode, applied, checked, failedLookups, findings: [{ order, payment, action, outcome? }] }
 */
export async function reconcile({ cfg, repo, gateway, days = 7, apply = false }) {
  const { mode } = cfg;
  const orders = await repo.listForReconcile(mode, days);
  const findings = [];
  let failedLookups = 0;
  for (const o of orders) {
    let payments;
    try { payments = await gateway.fetchOrderPayments(o.razorpayOrderId); } catch { failedLookups++; continue; }
    for (const p of payments) {
      if (p.order_id !== o.razorpayOrderId || !['captured', 'refunded'].includes(p.status)) continue;
      const base = { razorpayOrderId: o.razorpayOrderId, paymentId: p.id, amount: Number(p.amount), currency: p.currency, mode };
      const refunded = Number(p.amount_refunded ?? 0);
      const extra = o.status === 'paid' && o.razorpayPaymentId !== p.id;
      let action;
      if (extra) action = refunded >= base.amount ? null : 'extra_payment';
      else if (refunded > o.refunded) action = 'record_refund';
      else if (o.status !== 'paid') action = 'confirm_payment';
      if (!action) continue;
      const finding = { order: o.razorpayOrderId, payment: p.id, action };
      // An extra payment needs a person: refund it on the Razorpay Dashboard.
      if (apply && action === 'record_refund') finding.outcome = await repo.recordRefund({ ...base, refunded });
      if (apply && action === 'confirm_payment') finding.outcome = await repo.confirmPayment(base);
      findings.push(finding);
    }
  }
  return { mode, applied: apply, checked: orders.length, failedLookups, findings };
}
