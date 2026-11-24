import nodemailer from 'nodemailer';

interface AbsenceEmailPayload {
  date?: string;
  memberName?: string;
  subteam?: string;
  reason?: string;
  note?: string;
}

interface VercelRequestLike {
  method?: string;
  body?: unknown;
}

interface VercelResponseLike {
  status: (code: number) => VercelResponseLike;
  json: (body: unknown) => void;
}

const DEFAULT_RECIPIENTS = ['kfinney@nsd.org', 'cdevidal@nsd.org', 'nethul2011@gmail.com'];

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getRecipients(): string[] {
  const configured = process.env.ABSENCE_NOTIFY_EMAILS;
  if (!configured?.trim()) {
    return DEFAULT_RECIPIENTS;
  }
  const parsed = configured
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : DEFAULT_RECIPIENTS;
}

function parsePayload(rawBody: unknown): AbsenceEmailPayload {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    try {
      return JSON.parse(rawBody) as AbsenceEmailPayload;
    } catch {
      return {};
    }
  }
  if (typeof rawBody === 'object') {
    return rawBody as AbsenceEmailPayload;
  }
  return {};
}

export default async function handler(req: VercelRequestLike, res: VercelResponseLike) {
  const smtpHost = process.env.SMTP_HOST?.trim() || 'smtp.gmail.com';
  const smtpUser = process.env.SMTP_USER?.trim() ?? '';
  const rawSmtpPass = process.env.SMTP_PASS?.trim() ?? '';
  const smtpPass =
    smtpHost.toLowerCase() === 'smtp.gmail.com' ? rawSmtpPass.replace(/\s+/g, '') : rawSmtpPass;
  const resendApiKey = process.env.RESEND_API_KEY?.trim() ?? '';

  if (req.method === 'GET') {
    const provider = smtpUser && smtpPass ? 'smtp' : resendApiKey ? 'resend' : 'none';
    res.status(200).json({
      ok: true,
      configured: Boolean((smtpUser && smtpPass) || resendApiKey),
      provider,
      hasSmtpUser: Boolean(smtpUser),
      hasSmtpPass: Boolean(smtpPass),
      hasResendApiKey: Boolean(resendApiKey),
    });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ sent: false, error: 'Method not allowed' });
    return;
  }

  const payload = parsePayload(req.body);
  const memberName = payload.memberName?.trim() ?? '';
  const date = payload.date?.trim() ?? '';
  const reason = payload.reason?.trim() ?? '';
  const note = payload.note?.trim() ?? '';

  if (!memberName || !date || !reason) {
    console.warn('[notify-absence] invalid payload: missing required absence details');
    res.status(400).json({ sent: false, error: 'Missing required absence details.' });
    return;
  }

  const recipients = getRecipients();
  const subject = `Team 10079 Absence: ${memberName} (${date})`;
  const textLines = [
    'FRC Team 10079 Absence Notification',
    '',
    `Member: ${memberName}`,
    `Meeting Date: ${date}`,
    `Reason: ${reason}`,
    ...(note ? [`Notes: ${note}`] : []),
  ];
  const textBody = textLines.join('\n');

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0A0A0A; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #D9DCE0; border-radius: 12px;">
      <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #1A73E8;">FRC Team 10079 · Absence Notice</p>
      <h2 style="margin: 0 0 16px; font-size: 20px; color: #0A0A0A;">${escapeHtml(memberName)}</h2>
      <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
        <tr>
          <td style="padding: 8px 0; color: #5F6368; width: 130px;">Meeting Date</td>
          <td style="padding: 8px 0; font-weight: 600;">${escapeHtml(date)}</td>
        </tr>
        <tr>
          <td style="padding: 8px 0; color: #5F6368;">Reason</td>
          <td style="padding: 8px 0; font-weight: 600;">${escapeHtml(reason)}</td>
        </tr>
        ${
          note
            ? `<tr>
          <td style="padding: 8px 0; color: #5F6368; vertical-align: top;">Notes</td>
          <td style="padding: 8px 0;">${escapeHtml(note)}</td>
        </tr>`
            : ''
        }
      </table>
    </div>
  `.trim();

  if (smtpUser && smtpPass) {
    try {
      const port = Number(process.env.SMTP_PORT || '465');
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: Number.isFinite(port) && port > 0 ? port : 465,
        secure: port === 465,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });

      await transporter.sendMail({
        from: `FRC Team 10079 Attendance <${smtpUser}>`,
        to: recipients.join(', '),
        subject,
        text: textBody,
        html: htmlBody,
      });

      console.log('[notify-absence] sent via smtp', {
        recipientCount: recipients.length,
        date,
      });
      res.status(200).json({ sent: true, provider: 'smtp', recipients });
      return;
    } catch (err: unknown) {
      console.error('SMTP absence email failed:', err);
      res.status(500).json({
        sent: false,
        error: err instanceof Error ? err.message : 'SMTP delivery failed',
      });
      return;
    }
  }

  if (resendApiKey) {
    try {
      const from = process.env.RESEND_FROM?.trim() || 'Team 10079 Attendance <onboarding@resend.dev>';
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: recipients,
          subject,
          text: textBody,
          html: htmlBody,
        }),
      });

      if (!response.ok) {
        const detail = await response.text();
        console.error('Resend absence email failed:', detail);
        res.status(500).json({ sent: false, error: 'Resend delivery failed' });
        return;
      }

      console.log('[notify-absence] sent via resend', {
        recipientCount: recipients.length,
        date,
      });
      res.status(200).json({ sent: true, provider: 'resend', recipients });
      return;
    } catch (err: unknown) {
      console.error('Resend absence email error:', err);
      res.status(500).json({
        sent: false,
        error: err instanceof Error ? err.message : 'Resend delivery failed',
      });
      return;
    }
  }

  console.warn('[notify-absence] skipped: email_not_configured', {
    hasSmtpUser: Boolean(smtpUser),
    hasSmtpPass: Boolean(smtpPass),
    hasResendApiKey: Boolean(resendApiKey),
  });
  res.status(200).json({ sent: false, reason: 'email_not_configured' });
}
