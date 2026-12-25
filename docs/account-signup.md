# Account signup by email

People interested in Yoyos leave their email in a chat. Ventas, Yoyos's sales agent (software), signs them up with a private server operation; the person receives one email, chooses a password on a web page and enters, with their store already created when the signup had its name. Reason: one email with its own text and expiry, instead of a registration with a random password followed by a password recovery.

This is a process apart from the normal registration, team invitations ([Access](access.md#joining)) and password recovery, which it does not change. It exists on the web only: the link opens in the browser and the person then signs in to the app with the same email and password.

```text
Ventas ── POST /api/account-signups ─▶ key ▶ data ▶ daily limit ▶ unverified account ▶ email
Person ── GET /activate-account?token= ─▶ form | already active | unusable | failed
Person ── POST /api/account-activations ─▶ password + verified email ─▶ invitations? ─▶ store ─▶ session
```

Sources of truth, under `apps/core`: `src/features/users/` (domain `account-activation.ts`, the three use cases, repository, email and HTTP schemas), `src/composition/account-signups.ts` (wiring, country and day), `app/routes/activate-account.tsx` (page), `AccountSignup` and `AccountSignupDay` in `prisma/schema.prisma`, and the texts in `app/locales.ts` (`emails`, `activation`).

## Operating it

The caller needs only the server's address and the key.

### Sign a person up

```sh
curl -X POST "$YOYOS_URL/api/account-signups" \
  -H "Authorization: Bearer $ACCOUNT_SIGNUP_KEY" \
  -H "Content-Type: application/json" \
  -d '{"email":"rosa@example.com","name":"Rosa Díaz","storeName":"Kira Store"}'
```

`email` is required; `name` (the person's) and `storeName` are optional. Case and surrounding spaces of the email do not matter. Each name has 1 to 120 characters without counting spaces at the ends. An unknown field, `null` or an empty name is refused, so a mistyped field is not lost in silence. Wait at least 20 seconds before treating the request as unanswered.

| Case | Answer | What Ventas does |
| --- | --- | --- |
| Email sent | `200 {"status":"email_sent"}` | Tells the person to check their inbox and spam |
| Email not sent, or not confirmed within 10 seconds | `200 {"status":"email_not_sent"}`. It may still arrive, and works | Repeats the signup; only the last link works |
| Account with a verified email | `200 {"status":"account_exists"}`; nothing was sent | Tells the person to sign in or use «¿Olvidaste tu contraseña?» |
| Invalid email, name or field | `400 INVALID_INPUT` with `issues: [{ field, reason }]`; nothing was created | Corrects it |
| Daily limit reached | `429 RATE_LIMITED`; nothing was created or sent | Tries the next day or tells Yoyos |
| Missing or wrong key, or operation off | `401 UNAUTHENTICATED`, identical in the three, before looking at the data | Tells Yoyos |
| Body above 100 kB | `413 PAYLOAD_TOO_LARGE` | Corrects it |
| Yoyos unavailable (`503 SERVICE_UNAVAILABLE`), or no answer | It may have been done | Repeats: it never duplicates the account |

No answer contains the link, or says whether the person has a store or invitations.

### Send the email again

The same request with only the email. It reuses the account, keeps the names received before, sends a new link valid for 3 more days and stops the previous one, even if the new email cannot be sent.

```sh
curl -X POST "$YOYOS_URL/api/account-signups" \
  -H "Authorization: Bearer $ACCOUNT_SIGNUP_KEY" \
  -H "Content-Type: application/json" \
  -d '{"email":"rosa@example.com"}'
```

### Change the key or pause the operation

| Task | How |
| --- | --- |
| Change the key | Generate one with `openssl rand -base64 32`, replace `ACCOUNT_SIGNUP_KEY` and redeploy `yoyos-web`. The previous key stops working; links already sent still work |
| Pause the operation | Empty `ACCOUNT_SIGNUP_KEY` and redeploy. Do not set the limit to 0: the limit and the days must be positive, and with 0 the server does not start |
| Run it locally | Set the variables in the root `.env`: the `web` service's environment in `compose.yaml` overrides `apps/core/.env` |

### Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `ACCOUNT_SIGNUP_KEY` | Empty: the operation is off | At least 32 characters. A shorter one also leaves it off and logs an error at startup, so a weak key is never accepted |
| `ACCOUNT_SIGNUPS_PER_DAY` | 50 | Daily limit of signups |
| `ACCOUNT_ACTIVATION_DAYS` | 3 | Validity of a link; the email states it |

An empty variable takes its default.

`compose.prod.yaml` does not pass these variables, so in production the operation is off and answers `401`. Turning it on takes these lines in the `environment` of `web` and a value of `ACCOUNT_SIGNUP_KEY` in `yoyos-web`. `compose.prod.yaml` changes only with the founder's explicit permission.

```yaml
      ACCOUNT_SIGNUP_KEY: ${ACCOUNT_SIGNUP_KEY:-}
      ACCOUNT_SIGNUPS_PER_DAY: ${ACCOUNT_SIGNUPS_PER_DAY:-50}
      ACCOUNT_ACTIVATION_DAYS: ${ACCOUNT_ACTIVATION_DAYS:-3}
```

## Signup rules

| Aspect | Rule and reason |
| --- | --- |
| Key | It only allows signing people up. Logs never carry it |
| New email | An account that cannot be used until activated, and one email; no verification or recovery email |
| Existing unverified account | The email is sent and its previous password stops working on signup, not on activation: whoever registered it never proved the email was theirs |
| Existing verified account | Nothing changes (password, sessions, name, store) and nothing is sent, also if it has no store or its access is deactivated |
| Repeating | Same account, new email and new expiry. What is sent replaces the previous value and what is omitted keeps it, so sending again needs only the email. This replaces also a name typed in a normal registration never verified, since nobody proved whose it was |
| Way to send again | Only repeating the signup; the page has no resend button. One operation covers it and the person is already in a chat with Yoyos |
| Daily limit | Counted per Lima day, one for all of Yoyos. Every request with a valid key and valid data counts, including repeats, failed sends and existing accounts, so a leaked key can neither send mass email nor test many addresses. Kept in the database: it survives deploys and holds with simultaneous requests (rejected: an in-memory limiter, which restarts on deploy) |
| Email result | The operation waits for it, unlike the other account emails, because Ventas must know what to tell the person |
| Country | The store is created in Peru. For a business elsewhere, Ventas omits `storeName` and the person chooses the country in the company form |
| Revealing existing accounts | Only this operation, with its key, says an email already exists; the public registration stays neutral |

### Activation email

Always in Spanish, subject «Activa tu cuenta de Yoyos y elige tu contraseña», with the address, the validity and **Activar mi cuenta**. It carries no received name, so a leaked key cannot write its own text in Yoyos's emails.

## Link and activation

| Aspect | Rule and reason |
| --- | --- |
| Link | `/activate-account?token=<signupId>.<secret>` on `BETTER_AUTH_URL`. `signupId` is stable per account; `secret` is 32 random bytes, new on each signup |
| Secret at rest | Only its SHA-256 is stored, so a copy of the database activates no account |
| Validity | 3 days, one use. Opening it does not spend it, because WhatsApp and email apps preview links; saving the password does |
| Old links | Recognized by `signupId`, so an active account answers «already active» to any link sent to it without keeping a table of links. The signup row stays after activation for this |
| Active account | Verified email and a password, computed on each read |
| Effect of saving | Verifies the email, sets the password, creates the store when it applies and signs the person in, unlike verifying a normal registration: they have just proved the email and chosen the password |
| Own process | Better Auth's verification and recovery do not issue or recognize this link; recovery keeps its 30 minutes. Each has its own text, expiry and effect (rejected: Better Auth's `verification` table, which deletes expired rows and has no place for the store name) |

### Page

It has the layout of the other account pages, without a menu, in Spanish and Portuguese; the email leads to the Spanish one. The server checks the link before rendering, so the form never shows first. The first state that applies wins:

| State | What it shows |
| --- | --- |
| The link could not be checked | «No pudimos revisar tu enlace.» and **Reintentar** («Revisando tu enlace…» while retrying) |
| Account already active, with any link sent to it | «Tu cuenta ya está activa», **Iniciar sesión** and **¿Olvidaste tu contraseña?** |
| Link expired, replaced or not recognized | «Este enlace ya no sirve», how to get another, and **Iniciar sesión** |
| Link valid | «Elige tu contraseña» with the account's email, «Contraseña» (8 to 128 characters) and **Activar y entrar** |

The form asks for «Tu nombre» (1 to 120 characters) only when the account has none, because it is shown to the team and printed on tickets and no screen changes it afterwards (rejected: deriving it from the email, a lasting wrong name). A name sent for an account that has one is ignored.

| Situation | What the person sees |
| --- | --- |
| Blank name, or password too short or long | The message next to each field, with what was typed kept; the link is not spent |
| Could not be saved | «No pudimos activar tu cuenta. Inténtalo de nuevo.», with what was typed |
| No answer | «No pudimos confirmar si tu cuenta se activó. Inténtalo de nuevo.»; if it had been saved, trying again shows «Tu cuenta ya está activa» |
| Saved | The person goes to `/dashboard`, and the existing redirects lead to Inicio, the invitation screen or the company form |
| They leave without saving | Nothing changes; the same link works until it expires |

### After the password is saved

Nothing that fails afterwards undoes the password or turns into an error.

| Situation | Result |
| --- | --- |
| Signup with a store name, no valid invitation | The store is created in Peru with the person as administrator |
| Signup without a store name | The company form |
| Valid team invitation at activation, not at signup | No store is created; the invitation screen offers **Unirme** or **Crear mi propia empresa** |
| Invitations cannot be read | No store is created; the invitation screen reads them again and offers **Reintentar** while the failure lasts, or shows the invitation or the company form if it has passed |
| The store cannot be created | The company form |
| Sign-in fails | «Tu cuenta ya está activa» with **Iniciar sesión** |
| Another account signed in on that browser | The activated account replaces that session, as when signing in |

The store is created after the activation commits, with the same company registration as the form; invitations are also read after it, because their database function requires a verified email.

### Before activating

| Situation | Result |
| --- | --- |
| «¿Olvidaste tu contraseña?» | It sets a password but does not verify the email, so the person still cannot sign in. The activation link works and its password replaces that one |
| Email verified by a normal registration email, with no password | The activation link works, with its store. If the password is set by recovery instead, the account is active, the received store name is not used and the company form shows |

## HTTP activation

`POST /api/account-activations`, used only by the page, takes `{ token, password, name? }` and needs no session: the token authorizes it. Only JSON is read, so another site's form cannot sign a browser into an account.

| Case | Answer |
| --- | --- |
| Activated | `200 {"status":"activated"}` with the session cookies |
| Already active, or saved but the sign-in failed | `200 {"status":"already_active"}`, without cookies |
| Expired, replaced or unknown link | `200 {"status":"unusable"}` |
| Invalid password or name | `400 INVALID_INPUT` with `issues` on `password` and `name`, all reported together |
| Not saved | `503 SERVICE_UNAVAILABLE` |

Both routes and the page answer `Cache-Control: no-store`; the page also sends `no-referrer`, since the token travels in the query. The signup route is mounted before the `/api` JSON parser and reads the body only after the key, so without a valid key not even malformed JSON answers differently.

## Data and concurrency

`users` owns the signup and the activation, because they create and change accounts; composition supplies companies, team and Better Auth, so `users` depends on none of them. Mobile and `shared/contracts` have nothing of these routes, because the app does not consume them.

The person's name is kept on the account and the store name on `AccountSignup` until activation with the link removes it. An account nobody activates stays without a store and can be signed up again at any time. No history of signups is kept: the daily counter holds only today and the previous day. Both tables are global, without row-level security, because they exist before the company.

Signup and activation lock the `user` row first, so they never wait for each other in a cycle. No transaction is open while the email is sent.

| Simultaneous operations | Result |
| --- | --- |
| Signup and activation, signup first | Saving answers that the link is unusable and writes nothing |
| Signup and activation, activation first | The signup answers that the account exists, without an email |
| Two activations, or two tabs | Activated once, one store; the second sees «Tu cuenta ya está activa» |
| Two signups of one email | One account; the last to commit holds the valid link |
| Signups at the limit | The request over the limit never passes |

## Accepted limits

- With a valid invitation, a person who chooses to create their own company types the store's name again.
- A signup without the person's name, whose email is verified by a normal registration and whose password is then set by recovery, ends active with an empty name: only the activation page asks for it.
- An account that becomes active without the link keeps the unused store name in `AccountSignup` until the account is deleted.
- **Reintentar** without connection shows the generic error page.
- Better Auth's public registration creates the user and its password in two steps. A signup that falls between them can leave that password stored until the activation replaces it. It cannot sign in unless the person also opens the separate verification email.
- `account` has no unique key on user and provider: a recovery and an activation saved at the same instant on an account without a password may create two credential rows, and sign-in may use the one not typed last. Both come from the same inbox and another recovery overwrites both. Rejected: the unique key, which would change Better Auth's flows.
- Yoyos keeps no count of signups that end activated. The signed-up emails are in Ventas's chats, and Yoyos's operator looks up by hand in the database which were activated; Ventas cannot.
- Not offered: an administration screen, sending the link by WhatsApp, plans or charges, bulk import and other languages for the email.

## Logs

| Event | Meaning |
| --- | --- |
| `account_signup_key_invalid` | The configured key is too short; logged at startup |
| `account_signup_refused` | Refused by the key, with `reason`: `off`, `missing_key`, `wrong_key` |
| `account_signup_limit_reached` | Daily limit reached |
| `account_signup_completed` | Signup done, with its status |
| `email_account_activation_failed` | The activation email was not sent |
| `account_activated` | Password saved, with `store` (`created`, `not_requested`, `invited`, `invitations_unavailable`, `failed`) and `signedIn` |
| `account_activation_invitations_failed` | Reading the invitations failed unexpectedly, so no store was created |
| `account_activation_sign_in_failed` | Saved, but the sign-in failed |
| `unable_to_take_signup_slot`, `unable_to_sign_up_account`, `unable_to_read_activation`, `unable_to_activate_account` | Database failures |

Never logged: the token, the secret or its hash, `signupId`, the key, emails, names or URLs.
