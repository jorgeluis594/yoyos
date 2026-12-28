# Adding emails

Email delivery runs on the `apps/core` server. Keep each email's content and sending logic in the feature that owns it; use `src/shared/emails` for the common layout and transport.

## Add a template

1. Create a React component with typed props in the feature's `infrastructure/emails` directory. Pass in the data it needs; do not read environment variables or fetch data inside the template.
2. Wrap its content in `EmailLayout` from `src/shared/emails/components/email-layout.tsx`. It provides the brand header with a translated `category` (for example "Tu cuenta" or "Seguridad"), a band with the `fallbackUrl` for clients that block the button, and the notice outside the card. An email with no button, such as an internal alert, passes no `fallbackUrl`: the band and the «ignore this email» notice are left out.
3. Compose only the content blocks the email needs from `email-content.tsx`: `EmailTitle`, `EmailText`, `EmailButton`, `EmailNote`, and `EmailDetails` for key–value rows. Emails need not share the same blocks: a simple action uses title, text, button and note; an email carrying data such as an address, order or amount adds `EmailDetails` before the button.
4. Take colors, radii and font from `email-theme.ts`, which reads `docs/design-tokens.json`; do not write literal colors in templates. Add the `email-*` class matching each colored element so supporting clients apply dark mode.
5. Render the component with `render` from `@react-email/render`, then use `emailPlainText` from `email-layout.tsx` on the HTML. Send both formats.

## Send the email

1. Define a feature-specific sending function or application port when a use case needs one. Its inputs should describe the email's purpose and required data, not HTML or transport settings.
2. In the feature's infrastructure, prepare the subject and render the template. Pass `{ to, subject, html, text, idempotencyKey }` to a `SendEmail` function from `src/shared/emails/application/send-email.ts`.
3. In the feature's `composition.ts`, inject the configured `sendEmail` exported by `src/shared/emails/composition.ts`. The shared composition chooses SMTP or Resend from server environment variables. Importing it never fails: without valid variables `configuredSender` is an error value and `sendEmail` answers `EMAIL_SEND_FAILED`. The web process calls `requireEmailConfiguration()` at startup, so it refuses to start without them.
4. Handle the returned `Result`. A successful result means the transport accepted the message; it does not confirm delivery. Rendering and sending failures use `EMAIL_RENDER_FAILED` and `EMAIL_SEND_FAILED`.

For local testing, Compose sends SMTP email to Mailpit at `http://localhost:8025`. New templates use the same transport without changing its adapters.

## Email from the worker

The worker starts without the email variables. It sends one kind of email: the founder's alert for a boleta or factura that failed (job `send-tax-submission-alerts`, registered with `INVOICING_ENABLED`), to `INVOICING_ALERT_EMAIL`, in Spanish. Without a recipient or a sender the alerts are recorded as pending and go out once both are configured. A failed send is retried once a minute with the same idempotency key, up to `INVOICING_ALERT_ATTEMPTS` (5). SMTP, used in local development, does not discard duplicates.

## Waiting for the result

The verification and recovery emails are sent without waiting. When the caller has to say whether the email left, as the team invitation and the [account activation](account-signup.md) do, the sending function returns the `Result` and bounds the wait with `sendEmailWithin` (`src/shared/emails/application/send-email-within.ts`), because `SendEmail` sets no timeout: after it, the email is reported as not sent even though it may still arrive. Send after the transaction commits.
