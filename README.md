\
# Team 97 — Daymark To-Do App

A multi-user to-do list web app built for the ATF Team Warmup exercise.

## Features

- Email/password sign-up, login and logout
- Password hashing with bcrypt
- Persistent server-side sessions stored in PostgreSQL
- User-owned lists: create, rename and delete (with confirmation)
- User-owned items: add, edit, mark done/open and delete
- Open-item counts
- Server-side data storage and ownership checks on every list/item route
- Responsive desktop and mobile layout
- Optional evaluation account seeded from environment variables

## Stack

- Node.js 20+
- Express and EJS
- PostgreSQL (`pg`) for users, lists, items and sessions
- `bcryptjs` for password hashing
- `express-session` and `connect-pg-simple` for persistent sessions
- Helmet and express-rate-limit for baseline security controls

## Run locally

1. Install Node.js 20 or later.
2. Clone the repository.
3. Run `npm install`.
4. Copy `.env.example` to `.env`.
5. Set `DATABASE_URL` to a PostgreSQL connection string and set a long random `SESSION_SECRET`.
6. Run `npm start`.
7. Open `http://localhost:3000`.

The app creates its required tables and indexes automatically on startup.

## Deploy on Render (free web service + external PostgreSQL)

1. Create a PostgreSQL database with a provider that offers a free tier, such as Neon or another PostgreSQL host. Check that provider's current free-tier limits and retention policy before relying on it for judging.
2. Copy its connection string. Keep it private.
3. In Render, create a Web Service connected to this repository.
4. Set:
   - Runtime: Node
   - Build command: `npm install`
   - Start command: `npm start`
   - Branch: `main`
5. Choose the Free web service instance.
6. Add these environment variables in Render:
   - `NODE_ENV` = `production`
   - `DATABASE_URL` = the external PostgreSQL connection string
   - `SESSION_SECRET` = a long, unique random value
   - `DEMO_EMAIL` = the evaluation account email
   - `DEMO_PASSWORD` = a unique password of at least 12 characters
7. Deploy and wait for the logs to show the server listening successfully.
8. Open the public HTTPS URL and visit `/health`. It should return `{"status":"ok","database":"connected"}`.
9. Test signup, login, logout, list/item operations, and data isolation using two separate accounts.

Do not commit database URLs, passwords, `.env` files or secrets to GitHub. Configure them only in Render's environment settings. The demo account is created on first startup if both demo variables are set and the email does not already exist.

## Acceptance checklist

- [ ] Sign up with a new email and password
- [ ] Duplicate email and incorrect login show clear errors
- [ ] Session remains after refresh and ends after logout
- [ ] Signed-out visitors are redirected from `/lists`
- [ ] Create, rename and delete a list
- [ ] Add, edit, complete, reopen and delete an item
- [ ] Open-item count updates correctly
- [ ] A second account cannot access the first account's lists or items, including by changing URL IDs
- [ ] Log in from another browser/device and verify PostgreSQL data persists
- [ ] Test desktop and phone layouts
- [ ] Confirm HTTPS and evaluation account with one list containing open and done items

## Known limitations

- No email verification or password-reset flow.
- This is a warmup prototype, not a production task-management service.
- For production, add CSRF protection, account recovery, monitoring, database backups, stricter security headers and operational alerting.
- The free hosting/database providers may sleep, impose quotas or change free-tier terms. Check availability before Demo Day.

## Team

Team 97 — five members. Team skills identified: programming, databases and web development.
