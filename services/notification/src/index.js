// Mocked Notification Service: turns status events into emails in the MailHog test inbox.
// It resolves the recipient address itself, so no email address ever travels in an event.
const express = require('express');
const nodemailer = require('nodemailer');
const { Bus, log } = require('../shared/messaging');
const { healthRoutes } = require('../shared/http');

const SERVICE = 'notification';
const PORT = Number(process.env.PORT || 3005);
const bus = new Bus({ url: process.env.AMQP_URL, service: SERVICE }).start();
const mailer = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'mailhog',
  port: Number(process.env.SMTP_PORT || 1025),
  secure: false,
});

// Synthetic directory: officer id -> test address.
const addressOf = (officerId) => `${officerId.toLowerCase()}@students.example.edu`;

// Idempotency for a stateless consumer: remember the last 10,000 event ids.
const seen = new Set();
function firstTime(eventId) {
  if (seen.has(eventId)) return false;
  seen.add(eventId);
  if (seen.size > 10000) seen.delete(seen.values().next().value);
  return true;
}

const LABELS = {
  PENDING_ADVISER: 'waiting for your adviser',
  PENDING_DEAN: 'waiting for the dean',
  PENDING_SASO: 'waiting for SASO',
  RETURNED: 'returned for revision',
  APPROVED_AWAITING_RELEASE: 'approved; funds are being prepared',
  FUNDS_RELEASED: 'funds released',
  LIQUIDATION_PENDING: 'liquidation submitted, pending Finance review',
  LIQUIDATED: 'liquidated and closed',
};

bus.consume('notif.status-changed', ['activity.status-changed'], async (m) => {
  if (!firstTime(m.eventId)) return;
  const d = m.data;
  await mailer.sendMail({
    from: 'SASO Activity Platform <no-reply@example.edu>',
    to: addressOf(d.recipientOfficerId),
    subject: `[${d.proposalId}] Status: ${LABELS[d.newStatus] || d.newStatus}`,
    text: `Your activity proposal ${d.proposalId} is now: ${LABELS[d.newStatus] || d.newStatus}.\nChanged by: ${d.actorRole}.\n\nThis is a test message from a synthetic-data demo.`,
  });
  log('info', 'notification_sent', { eventId: m.eventId, proposalId: d.proposalId, newStatus: d.newStatus });
});

bus.consume('notif.fund-released', ['fund.released'], async (m) => {
  if (!firstTime(m.eventId)) return;
  const d = m.data;
  await mailer.sendMail({
    from: 'Finance Office <no-reply@example.edu>',
    to: addressOf(d.requestedByOfficerId),
    subject: `[${d.proposalId}] Funds released: voucher ${d.voucherNo}`,
    text: `PHP ${d.amount.toFixed(2)} for proposal ${d.proposalId} was released under voucher ${d.voucherNo}.\nPlease submit liquidation after the activity.`,
  });
  log('info', 'notification_sent', { eventId: m.eventId, proposalId: d.proposalId, voucherNo: d.voucherNo });
});

const app = express();
healthRoutes(app, { service: SERVICE, bus });
app.listen(PORT, () => log('info', 'listening', { service: SERVICE, port: PORT }));
