/** Reusable HTML email templates with simple {{variable}} interpolation. */

export type EmailTemplateName =
  | "verify-email"
  | "reset-password"
  | "welcome"
  | "payment-succeeded"
  | "payment-failed"
  | "invoice";

export interface EmailTemplate {
  subject: string;
  html: string;
  text: string;
}

function layout(title: string, body: string, appName = "BackendOS"): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1a1a1a;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px;">
      <h1 style="font-size:20px;margin:0 0 16px;">${title}</h1>
      ${body}
      <p style="margin-top:32px;font-size:12px;color:#6b7280;">${appName} · automated message, please do not reply.</p>
    </div>
  </body>
</html>`;
}

export function renderTemplate(
  template: EmailTemplateName,
  variables: Record<string, string | number | undefined>,
  appName = "BackendOS",
): EmailTemplate {
  const interpolate = (value: string): string =>
    value.replace(/{{\s*(\w+)\s*}}/g, (_, key: string) => String(variables[key] ?? ""));

  const subjects: Record<EmailTemplateName, string> = {
    "verify-email": "Verify your email address",
    "reset-password": "Reset your password",
    welcome: `Welcome to ${appName}`,
    "payment-succeeded": "Payment received",
    "payment-failed": "Payment failed",
    invoice: "Your invoice",
  };

  const bodies: Record<EmailTemplateName, string> = {
    "verify-email": `
      <p>Hi {{name}},</p>
      <p>Confirm your email address to activate your account.</p>
      <p><a href="{{url}}" style="display:inline-block;background:#2563eb;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;">Verify email</a></p>
      <p style="font-size:12px;color:#6b7280;">If the button does not work, open: {{url}}</p>`,
    "reset-password": `
      <p>Hi {{name}},</p>
      <p>We received a request to reset your password. This link expires in 60 minutes.</p>
      <p><a href="{{url}}" style="display:inline-block;background:#2563eb;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;">Reset password</a></p>
      <p style="font-size:12px;color:#6b7280;">If you did not request this, you can safely ignore this email.</p>`,
    welcome: `
      <p>Hi {{name}},</p>
      <p>Your account is ready. You are a member of <strong>{{organization}}</strong>.</p>`,
    "payment-succeeded": `
      <p>Hi {{name}},</p>
      <p>We received your payment of <strong>{{amount}} {{currency}}</strong>.</p>
      <p style="font-size:12px;color:#6b7280;">Reference: {{reference}}</p>`,
    "payment-failed": `
      <p>Hi {{name}},</p>
      <p>Your payment of <strong>{{amount}} {{currency}}</strong> could not be processed.</p>
      <p>Reason: {{reason}}</p>`,
    invoice: `
      <p>Hi {{name}},</p>
      <p>Your invoice <strong>{{reference}}</strong> for <strong>{{amount}} {{currency}}</strong> is attached.</p>`,
  };

  const html = layout(interpolate(subjects[template]), interpolate(bodies[template]), appName);
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { subject: interpolate(subjects[template]), html, text };
}
