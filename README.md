# BATTLE GRID ESPORTS — Red & Black Scrim Booking Portal

This version applies the requested branding and booking/privacy changes to the original Shadow Grid starter.

## What changed
- Uses the supplied `public/battle-grid-logo.png` logo.
- Changes branding to **BATTLE GRID ESPORTS** and the visual theme to red/black.
- Removes Leader UID from the registration form, public slot list and admin list.
- Adds a **Book a Slot** button to each active scrim.
- Each booking receives a private 36-character access code. The browser stores it locally and displays it after booking; save/copy it if you need to use another device.
- Room ID/password are no longer included in the public API response.
- A private endpoint returns room details only for scrims linked to access codes whose bookings are **Confirmed** by the admin.
- Admin can publish each scrim's room ID/password and choose its visibility duration.

## Run locally
1. Install Node.js LTS.
2. In this folder, run `npm install`.
3. Create a `.env` file (do not commit or share it) with:
   - `MONGODB_URI=your_mongodb_connection_string`
   - `JWT_SECRET=a_long_random_secret`
   - `ADMIN_EMAIL=your_admin_email`
   - `ADMIN_PASSWORD=your_strong_admin_password`
   - `CLIENT_ORIGIN=http://localhost:5000`
4. Run `npm run dev`.
5. Open `http://localhost:5000`.

## Admin workflow
1. Log in through **Admin Login**.
2. Open **Manage Teams & Payments** and approve a booking after checking its payment screenshot.
3. Open **Room ID & Password (Admin Only)**, enter credentials for the matching scrim, set the visible duration, and press **Publish Room**.
4. Only a visitor with a private access code for a confirmed booking in that scrim can see those credentials while the publish window is active.

## Multiple bookings
A team can book more than one scrim by submitting a separate booking for each desired time. Each booking creates its own access code. Keep all codes in the same browser or save them securely; after each booking is approved, the matching room will appear. If all scrims are booked and approved, all corresponding room details can appear.

## Important deployment / data notes
- The old version required a Leader UID. This version does not. Existing old bookings remain in MongoDB but do not have the new private access code. For room access, ask those teams to submit a new booking (or have a developer migrate records and issue codes).
- The access code is a bearer secret. Anyone who has it can view room details for that booking. Do not post it publicly. For production, add team login/OTP and rate limiting to `/api/my-rooms`.
- The browser keeps codes in localStorage. Clearing browser data or changing devices means the code must be entered/recovered; the current UI stores it automatically only on the device used to book.
- Room credentials are protected from the public API, but this is an MVP, not a security audit. Use HTTPS, keep `.env` private, use a strong admin password/JWT secret, back up MongoDB, and restrict database access.
- Payment screenshot upload remains limited to JPG/PNG/WEBP up to 3 MB.


## Latest booking and room behavior
- Admin rejection permanently deletes the booking, so it disappears from the admin booking list and the player's private booking/room lookup.
- Admin confirmation changes the booking to Confirmed.
- Room ID and password are configured separately for each scrim (8 PM, 10 PM, 3 PM, 12 AM).
- A player can see credentials only when their private booking access code belongs to a Confirmed booking for that same scrim.
- Published room credentials remain visible to confirmed bookings for that scrim until the admin changes or clears them.
- The navigation now opens as a slide-out menu inspired by the reference store layout, with Home, My Team/Register, Slot List, Room Details, Notices, and Admin Login.


## Two-room booking setup
The website now provides eight independent rooms: 8 PM Room 1 and Room 2, 12 PM Room 1 and Room 2, 3 PM Room 1 and Room 2, and 10 PM Room 1 and Room 2. Each room has its own booking capacity of 60 teams, booking list, payment verification, and room ID/password publishing fields. Existing bookings in the previous 8 PM, 10 PM, 3 PM, and 12 AM slots are migrated to the corresponding Room 1 when the server starts.
