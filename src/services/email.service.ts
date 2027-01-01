import { env } from '../config/env';

export async function sendPasswordResetEmail(
  email: string,
  token: string
): Promise<void> {
  const resetUrl = new URL('/reset-password', env.FRONTEND_URL);
  resetUrl.searchParams.set('token', token);

  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': env.BREVO_API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sender: { name: 'FlowPilot', email: env.EMAIL_FROM },
      to: [{ email }],
      subject: 'Reset your FlowPilot password',
      textContent: `Reset your password: ${resetUrl.toString()}\nThis link expires in 15 minutes.`,
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new Error('Password reset email delivery failed');
  }
}