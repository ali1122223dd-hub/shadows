# Shadow Grid Scrims Website (Starter MVP)

This is a working starter project with:
- Player-facing scrim dashboard and registration form
- 4 default scrims (8 PM, 10 PM, 3 PM, 12 AM), each initially set to 17 slots
- Payment screenshot upload (JPG/PNG/WEBP, up to 3 MB)
- Pending registration until admin approval
- Admin login, team approval/rejection, entry fee and slot management
- Admin-controlled Room ID/password publication window
- Admin-controlled map list, current map index, notice and WhatsApp contact

## 1. Install tools
Install Node.js LTS and Visual Studio Code. Open this folder in VS Code.

## 2. Create MongoDB database
Create a free MongoDB Atlas account and a database cluster. Create a database user and allow your development IP address in Network Access. Copy the Node.js connection string.

## 3. Configure environment
Copy `.env.example` to `.env` and fill in:
- `MONGODB_URI`
- `JWT_SECRET` (use a long random secret)
- `ADMIN_EMAIL`
- `ADMIN_PASSWORD` (choose a strong private password)
- `CLIENT_ORIGIN=http://localhost:5000`

Never share your `.env` file or upload it to GitHub.

## 4. Run locally
Open Terminal in VS Code:
```bash
npm install
npm run dev
```
Open `http://localhost:5000`. The first startup creates the 4 scrims and the admin account from `.env`.

## 5. Test
- Open Admin Login in the website and sign in with your `.env` admin email/password.
- Submit a player registration with a payment screenshot.
- Admin approves/rejects it from Admin Panel.
- Admin can update each scrim's entry fee and slot count.
- Admin can publish a Room ID/password for a chosen number of minutes (default 5).
- Admin can update map rotation, notice and WhatsApp contact.

## 6. Deployment overview
- Backend: deploy this Node/Express project to a Node hosting service such as Render. Add all `.env` values in the hosting dashboard.
- Frontend: this starter serves frontend files from Express's `public` folder, so the simplest first deployment is to deploy the whole project as one Node web service. For separate Netlify frontend + backend hosting, the frontend API calls must be changed to the backend URL and CORS configured. That split deployment is a later setup step.
- Free hosting providers can sleep, restart or have limited resources. Check current provider limits before relying on live scrims.

## Important limitations before public launch
- This is an MVP, not a production audited payment system.
- Admin approves payments manually; no bank/payment gateway is connected.
- Payment screenshots are stored as base64 in MongoDB for this starter. For a real public site, move them to private object storage and add access controls.
- The Room ID/password expiry is enforced by the API response, not by deleting the values from the database. Expired credentials are not returned publicly.
- Map duration and current map are stored, but automatic timed map rotation is not yet implemented; admin changes the current map index manually.
- Add stronger validation, audit logs, backups, HTTPS, CAPTCHA and admin password-change flow before public use.
