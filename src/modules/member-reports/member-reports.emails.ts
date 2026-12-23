const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const page = (body: string) =>
  `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#333;max-width:560px;margin:0 auto;padding:24px">${body}</div>`;

export function newReportEmail(openReports: number, siteUrl?: string): { subject: string; html: string } {
  const link = siteUrl ? `${siteUrl.replace(/\/+$/, '')}/admin/reports` : null;
  return {
    subject: 'Aurora - New member report to review',
    html: page(
      '<p>A member has been reported on Aurora Matrimony.</p>' +
        `<p>Reports waiting for a decision: <strong>${openReports}</strong></p>` +
        (link
          ? `<p><a href="${escapeHtml(link)}">Open Member Reports</a> (admin sign-in needed)</p>`
          : '<p>Open Member Reports in the admin area to review it.</p>'),
    ),
  };
}

export function warningEmail(firstName?: string | null): { subject: string; html: string } {
  return {
    subject: 'Aurora - A warning about your account',
    html: page(
      `<p>Dear ${escapeHtml(firstName?.trim() || 'member')},</p>` +
        '<p>Our team reviewed a report about your activity on Aurora Matrimony and found that it breaks our rules on ' +
        'respectful behaviour or honest profiles.</p>' +
        '<p>Please check your profile and messages. If this happens again, your account may be suspended or removed.</p>' +
        '<p>If you think this is a mistake, contact us through the Contact page on our website.</p>' +
        '<p>Aurora Matrimony</p>',
    ),
  };
}
