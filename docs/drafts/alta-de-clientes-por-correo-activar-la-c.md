# Customer signup by email: product definition

**Status:** draft with one open question. Accounts, the company form, team invitations, password recovery and account emails already exist. Complements [Access](../access.md) and [Adding emails](../email-module.md). Todoist task `6jFmXcJHwCQ43j73`. 24/12/2026.

## Problem and situation

People interested in Yoyos leave their email on TikTok or WhatsApp, and Ventas offers to create their account. Today Ventas registers the email with a random password and requests a password reset. Rosa receives two emails, one of them says «Recupera tu contraseña» although her account is new, and that link expires in 30 minutes, often before she opens her inbox.

## Goal

Ventas signs a person up with their email; the person receives one email, chooses a password and enters. Hypothesis: more of the people signed up by Ventas get in without asking for help. It would show in the share of signups that end activated.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Ventas, Yoyos's sales agent (software), in a chat with an interested person | Sign them up and know what to tell them | Private server operation, no screen |
| Person who gave their email in a chat and opens it later, usually on their phone | Choose a password and enter | Email and web page |

## First-version scope

- Signup with email and, optionally, the person's name and the store's name.
- One activation email and one activation page.
- Creation of the store on activation, when the signup had its name.
- Repeating the signup, which is also how the email is sent again.
- A key of its own for the operation and a daily limit.
- `docs/` explains how to sign up, send again and change the key.

The mobile app does not change: the link opens in the browser, and afterwards the person signs in to the app with the same email and password.

## Out of this version

Administration screen for signups, sending the link by WhatsApp, plans or charges, bulk import and other languages.

## Flow

1. Rosa gives her email in the chat. Ventas signs up `rosa@example.com`, «Rosa Díaz», «Kira Store».
2. Yoyos answers that the email was sent. Ventas tells Rosa to look for it.
3. Rosa opens the email and taps **Activar mi cuenta**.
4. She types a password and taps **Activar y entrar**.
5. Her email is verified, Kira Store is created in Peru with her as administrator, and she enters its Inicio already signed in.

Other paths:

- **Without a store name:** step 5 ends in today's company form, «Crea tu empresa».
- **With a valid team invitation when activating:** no store is created, even if the signup had its name. She sees today's invitation screen and chooses **Unirme** or **Crear mi propia empresa**.
- **She does not activate:** there is no store. Ventas repeats the signup when she writes again.

## Screens

**Email.** Always in Spanish. Fixed text: it carries neither the person's nor the store's name.

| Part | Text |
| --- | --- |
| Subject | «Activa tu cuenta de Yoyos y elige tu contraseña» |
| Category | «Tu cuenta» |
| Title | «Activa tu cuenta» |
| Body | «Creamos tu cuenta de Yoyos con este correo. Elige tu contraseña para entrar.» |
| Details | «Correo»: `rosa@example.com`; «El enlace vence en»: «3 días» |
| Button | **Activar mi cuenta** |
| Notice | The current one of every email: «Si no solicitaste este correo, puedes ignorarlo.» |

**Activation page.** Same layout as the other account pages, without a menu.

- Title «Elige tu contraseña» and, below, «Entrarás a Yoyos con rosa@example.com.».
- Field «Contraseña», with the show control of today's forms, from 8 to 128 characters.
- Field «Tu nombre» above it, required, only if the signup had no name (Question 1).
- Main action **Activar y entrar**; while saving, «Activando…», and it cannot be tapped twice.

| State | What it shows |
| --- | --- |
| Link valid | The form |
| Account already active | «Tu cuenta ya está activa», «Inicia sesión con tu correo y tu contraseña.», **Iniciar sesión** and **¿Olvidaste tu contraseña?** |
| Link expired, replaced by a newer one, or incomplete | «Este enlace ya no sirve», «Venció o te enviamos uno más reciente. Busca el último correo de Yoyos o pídenos otro en el chat donde nos diste tu correo.» |
| The link could not be checked | «No pudimos revisar tu enlace.» and **Reintentar** |

## Rules

### Signup

| Aspect | Behavior |
| --- | --- |
| Data | Email, required; person's name and store's name, optional. Case and surrounding spaces of the email do not matter. A store name follows the company form: 1 to 120 characters |
| Country | The store is created in Peru. For a business in another country, Ventas omits the store's name and the person chooses the country in the company form |
| New email | An account that cannot be used until activated, and one email. No verification or recovery email |
| Existing unverified account | The activation email is sent. Its previous password stops working on signup, not on activation, because whoever registered it never proved the email was theirs |
| Existing verified account | Nothing changes (password, sessions, name, store) and no email is sent, also if it has no store or its access is deactivated |
| Repeating | Same account, a new email, 3 more days, and the previous link stops working even if the new email could not be sent |
| Data when repeating | What is sent replaces the previous value; what is omitted keeps it, so sending again needs only the email. A name the person typed when registering by themselves is never replaced |
| Daily limit | 50 signups per day (initial value, adjustable), from 00:00 Lima time. Every request with a valid key and valid data counts, including repeats, failed sends and accounts that already exist: a leaked key can neither send mass email nor test many addresses |

### What Ventas gets back

| Case | Answer | What Ventas does |
| --- | --- | --- |
| Email sent | Signup done, email sent | Tells the person to check their inbox and spam |
| Email not sent, or no confirmation within 10 seconds | Signup done, email not sent. It may still arrive, and works | Repeats the signup; only the last link works |
| Verified account | The account already exists; nothing was sent | Tells the person to sign in or use «¿Olvidaste tu contraseña?» |
| Invalid email or names | Which datum is wrong; nothing was created | Corrects it |
| Daily limit reached | Limit reached; nothing was created or sent | Tries the next day or tells Yoyos |
| Missing or wrong key, or operation off | The same refusal always, before looking at the data, so it never reveals whether the email exists | Tells Yoyos |
| Yoyos unavailable, or no answer | It may have been done | Repeats: it never duplicates the account |

No answer contains the link, nor says whether the person has a store or invitations.

### Link and activation

| Aspect | Behavior |
| --- | --- |
| Validity | 3 days, one use. Opening it does not spend it, because WhatsApp and email apps preview links; saving the password does |
| Effect of saving | Verifies the email, sets the password, creates the store if it applies and signs the person in |
| Invitation | Checked when activating, not at signup. If it cannot be checked, no store is created and today's invitation screen offers **Reintentar** |
| Account activated by another way | If the person already has a verified email and a password, a pending link changes nothing and shows «Tu cuenta ya está activa» |
| Another account signed in on that browser | The activated account replaces that session, as when signing in |
| Signup repeated while the person chooses a password | The first to finish wins. If the signup did, saving shows «Este enlace ya no sirve» and the new email is the valid one. If saving did, the signup answers that the account exists |
| Saved twice, or in two tabs | Activated once, one store. The second sees «Tu cuenta ya está activa» |

### Key

The key only allows signing people up. Without a configured key the operation is off. Changing it affects nothing else: the previous one stops working and the links already sent still work.

## When something fails

| Situation | What the person sees | What they can do |
| --- | --- | --- |
| Password too short or too long | «La contraseña debe tener entre 8 y 128 caracteres.» next to the field | Correct it; the link is not spent |
| Could not be saved | «No pudimos activar tu cuenta. Inténtalo de nuevo.», with what they typed | **Activar y entrar** again |
| No answer | «No pudimos confirmar si tu cuenta se activó. Inténtalo de nuevo.» | Try again; if it had been saved, they see «Tu cuenta ya está activa» |
| Password saved, but the store was not created | Today's company form | Create it there. The password is not undone |
| Password saved, but signing in failed | «Tu cuenta ya está activa» | **Iniciar sesión** |
| They leave without saving | Nothing changed | Open the same link again within the 3 days |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Ventas | The result of each signup | Sign up and repeat | See the link, read or change accounts, reach the database or the server |
| Person with the link | The email of the account | Activate that account once | Change an active account |

The public registration stays neutral about existing emails; only this operation, with its key, says so. Logs show neither the link nor emails nor names.

## Information that is kept

The account and the names received, until activation uses them. An account nobody activates stays without a store and can be signed up again at any time. No history of signups is kept.

## Closed decisions

| Decision | Why |
| --- | --- |
| The activation link is a process apart from password recovery, which stays at 30 minutes | Each has its own text, expiry and effect |
| Repeating invalidates the previous link, unlike today's verification and recovery links | Founder's decision for this link only |
| Activating signs the person in, unlike verifying a normal registration | They have just proved the email and chosen the password |
| The operation waits for the email's result, unlike the other account emails | Ventas must know what to tell the person |
| Repeating the signup is the only way to send again; the page offers no button | One operation covers it, and the person is already in a chat with Yoyos |
| The email carries no received names | A leaked key could not write its own text in Yoyos's emails |
| Normal registration, team invitations and password recovery do not change | They work and serve other cases |

## Acceptance criteria

1. Signup of `rosa@example.com` with «Kira Store»: exactly one email arrives. On saving the password she enters Kira Store as administrator, in Peru, without signing in.
2. Signup without a store name: after saving she sees the company form.
3. Nobody activates: no store exists.
4. The link is opened several times, also by a preview, and still activates the account.
5. The signup is repeated with only the email: one account, the first link says «Este enlace ya no sirve», the second creates Kira Store.
6. The link is opened after 3 days: «Este enlace ya no sirve» and how to ask for another.
7. The link is opened after activating: «Tu cuenta ya está activa»; password and sessions do not change.
8. Signup over a verified account: the answer says it exists, no email leaves, and its password, sessions and store are the same.
9. Signup over an unverified account: its old password no longer works and activation does.
10. A signup with a store name and a valid invitation from another store: after saving she sees the invitation and no store was created.
11. The email cannot be sent: the answer says so, and repeating sends it to the same account.
12. A signup is repeated while the form is open: saving shows «Este enlace ya no sirve» and nothing changes.
13. The form is saved from two tabs: one store.
14. Without a configured key, without a key or with a wrong one: the same refusal for an existing and an unknown email.
15. Signup number 51 of the day: refused, with no account and no email.
16. No answer or log contains the link; logs contain neither emails nor names.
17. The whole path works in a phone's browser.
18. Normal registration, invitations and recovery behave as before.

## Open items and questions

1. If the signup has no person's name, where does it come from? It appears in the greeting, the team and the sale tickets, and today nobody can change it afterwards.
   - (1) The activation page asks for it, only in that case. Recommended: the name is right from the first day, for one more field.
   - (2) The part of the email before the @, such as «rosa.diaz92». Only the password is asked, but that name stays on her tickets.

Decided unless objected:

- 50 signups per day, counting repeats, failed sends and existing accounts.
- Stores are created in Peru; for another country, Ventas omits the store's name.
- When repeating, omitted data keeps its previous value.
- The previous password of an unverified account stops working on signup, not on activation.
- An expired link says to ask for another in the chat where the person gave their email; the page has no button for it.
- The email includes neither the person's nor the store's name.
- If the store cannot be created after saving the password, the person continues in the company form.
