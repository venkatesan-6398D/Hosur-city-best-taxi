# Hosur City Best Taxi

## Deploying on Hostinger

### First-time setup

From the `customer-web` directory, install dependencies and create your local
environment file:

```powershell
npm ci
Copy-Item .env.example .env.local
```

Set these values in `.env.local` before building. The Vite public client values
are compiled into the static website; never put service-role keys or provider
secrets in this file.

- `VITE_SUPABASE_URL`: the Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY`: the Supabase publishable/anon key
- `VITE_GOOGLE_MAPS_API_KEY`: optional browser key, restricted to your website
  domains and the Maps JavaScript/Places APIs

### Build and upload

Build the website from the `customer-web` directory:

```powershell
npm run build
```

Upload the **contents** of `customer-web/dist` into the domain's Hostinger
document root (usually `public_html`), including `index.html`, the `assets`
folder, and the hidden `.htaccess` file. Do not upload the source folder or put
the `dist` folder itself inside `public_html`; the document root must contain
`index.html` directly. The `.htaccess` file also routes direct requests such as
`/driver` back to the single-page app.

Set the Supabase Authentication **Site URL** to your Hostinger domain and add
the domain to its redirect URL allowlist (also allow `http://localhost:5173`
while developing). For Google or Facebook login, configure the provider callback
in both Supabase and that provider's developer console.

In Supabase Authentication > Sign In / Providers, enable Google and Facebook
and save each provider's client ID and secret. Copy the callback URL shown by
Supabase (usually `https://<project-ref>.supabase.co/auth/v1/callback`) into
that provider's OAuth redirect URI settings. Google also needs the local and
production website origins; Facebook needs the website domain and the same
callback URL in its Valid OAuth Redirect URIs. These provider credentials must
be entered in the dashboards, not in frontend code.

## Customer accounts and activity history

Email/password signup follows the Supabase **Confirm email** setting. When it is
enabled, customers must confirm the link sent to their inbox before logging in.
To allow immediate login after signup, turn off **Confirm email** in Supabase
Authentication settings. Existing unconfirmed accounts may need to be confirmed
manually in the Supabase Users page.

From `customer-web`, authenticate the Supabase CLI and link the existing
project. The project reference is the first part of its Supabase URL:

```powershell
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db push
```

Customer, driver, and admin signup, login, and explicit logout events are recorded in
`public.customer_auth_activity`. Project owners can review the records in the
Supabase Table Editor; row-level security prevents customers from reading
another user's activity. Passwords are never stored in this table. A browser
closing or an expired session is not an explicit logout event.

## Admin booking approvals

Open the admin page at `/admin` (for example,
`http://localhost:5173/admin`). The fragment URL `/#booking/admin` is not an
admin route. Create an admin user in Supabase Authentication > Users using an
email address, then set the user's role to `admin` from the Supabase SQL Editor:

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
  || '{"role":"admin"}'::jsonb
where email = 'your-admin-email@example.com';
```

Replace the example email with the exact admin account email, verify that one
user was updated, then sign in again so the role is refreshed. The admin page
uses Supabase email/password authentication; it does not use a username/password
embedded in the website. If an admin password has been shared in chat or source
control, change it in Supabase before using the account.

Customers submit booking requests from the main booking form. The request is
saved with `Pending confirmation`; the admin can review it in `/admin` and
confirm or cancel it. Drivers can review and contact customers in `/driver`.
Only an authenticated Supabase user with `app_metadata.role = 'admin'` can
confirm a booking. After linking the project and applying database migrations,
deploy the updated Edge Function:

```powershell
npx supabase functions deploy booking-otp
```

## Booking notifications

After a booking is saved, the `booking-otp` Edge Function sends a booking alert
to the configured business WhatsApp number and an acknowledgement SMS to the
customer through MSG91. The booking form reports whether each notification was
sent. Provider credentials and approved templates must be configured as
Supabase Edge Function secrets; bookings remain stored even if a notification
provider is not configured or is unavailable.

## Automatic WhatsApp booking notifications

The `booking-otp` Edge Function saves the booking first, then sends a WhatsApp
template notification to the configured business recipient. To enable it,
configure Meta WhatsApp Business Cloud API and create an approved Utility
template named `new_booking_alert` in English (`en`) with this body and
placeholders in this exact order:

```text
New taxi booking #{{1}}
Customer: {{2}}
Phone: {{3}}
Trip: {{4}}
Pickup: {{5}}
Drop: {{6}}
Travel date: {{7}} at {{8}}
Car: {{9}}
```

Set these as **Supabase Edge Function secrets**. Use a Cloud API-enabled sender
number and a recipient number that can receive the notification; keep the
recipient separate from the sender number.

- `WHATSAPP_ACCESS_TOKEN`: Meta Cloud API access token
- `WHATSAPP_PHONE_NUMBER_ID`: Cloud API sender's phone number ID
- `WHATSAPP_BOOKING_RECIPIENT`: recipient number with country code, digits only (for example `918438001838`)
- `WHATSAPP_BOOKING_TEMPLATE_NAME`: approved template name (`new_booking_alert`)
- `WHATSAPP_BOOKING_TEMPLATE_LANGUAGE`: approved template language code (`en`)
- `WHATSAPP_GRAPH_API_VERSION`: supported Meta Graph API version (for example `vXX.0`)

Never put the access token in frontend code or `.env` files. After setting the
secrets in Supabase, deploy the function:

```powershell
npx supabase functions deploy booking-otp
```

If WhatsApp is not configured or Meta rejects the notification, the booking
remains saved in Supabase and the website displays a manual WhatsApp fallback.

In MSG91, configure and approve a transactional SMS Flow/DLT template with
three variables, in this order: customer name (`VAR1`), booking ID (`VAR2`),
and trip details (`VAR3`). The message should tell the customer that the booking
request was received and that the admin will confirm the trip shortly.

Set these as **Supabase Edge Function secrets** (do not put the MSG91 auth key
in the frontend `.env` file):

- `MSG91_AUTH_KEY`: the MSG91 auth key
- `MSG91_CONFIRMATION_TEMPLATE_ID`: the approved MSG91 Flow template ID

Apply database migrations and deploy the Edge Function:

```powershell
npx supabase db push
npx supabase functions deploy booking-otp
```

If MSG91 is not configured or its API rejects the request, the booking remains
saved and the website tells the customer that the SMS could not be sent.





