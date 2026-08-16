# MATT REPAIRS pty ltd — Professional Funding Platform

## Included
- Mobile-friendly public donor page
- Live campaign counter backed by SQLite
- Supporter wall
- Donor name/message visibility choice
- Paystack payment initialization and verification
- Paystack webhook signature verification
- Secure server-side payment secret handling
- Admin login and dashboard
- Campaign goal setting
- Donation records and statuses
- Existing MATT REPAIRS business board

## Run locally
1. Install Node.js 18+.
2. Copy `.env.example` to `.env`.
3. Put your Paystack TEST public/secret keys in `.env`.
4. Change ADMIN_EMAIL and ADMIN_PASSWORD.
5. Run `npm install`.
6. Run `npm start`.
7. Open `http://localhost:3000`.
8. Open `http://localhost:3000/admin` for the dashboard.

## Payments
The platform uses Paystack's API. Keep the secret key ONLY on the server. Never place the secret key in browser JavaScript.

The payment form is configured for ZAR because the South African Paystack setup supports ZAR and settles international transactions in Rand by default. The campaign headline remains a $100,000 goal. If you want the live progress bar to convert ZAR to USD accurately, connect a trusted FX-rate service or set a manually reviewed rate in the admin/backend.

## Production checklist
- Use HTTPS.
- Set BASE_URL to your real HTTPS domain.
- Use a strong ADMIN_PASSWORD and SESSION_SECRET.
- Use Paystack LIVE keys only after testing.
- Configure the Paystack webhook URL as `https://YOURDOMAIN/api/paystack/webhook`.
- Put the app behind a production reverse proxy or managed Node host.
- Back up `data.sqlite`.
- Add Terms, Privacy, Refund/Chargeback and campaign-use disclosures before launch.
- Consider hiding donor email from the admin UI except where genuinely needed and limit admin access.

## Important campaign wording
Do not promise donors a financial return unless you have a properly structured and legally compliant investment/crowdfunding arrangement. This project is designed as a business-support/donation campaign.
