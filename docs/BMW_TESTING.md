# Testing BMW support with a real car

BMW support was built from BMW's documentation and has run on only one real car so far. Each further test with a real BMW or MINI shows what works. Two people can do it: the **owner** of the car, and the **host** who runs the app.

## For the owner

You need a BMW or MINI with an active ConnectedDrive contract, and you must be its main user in the My BMW or My MINI app. BMW CarData is offered mainly in the EU.

**What you share:** while the test runs, the host can see your car's identification number (VIN), location, mileage, battery level, and the charges of about the last 60 days with their places. Only do this with someone you trust. The app can only read. It cannot lock, start or change anything on the car.

1. Read BMW's CarData terms in the customer portal, and check that you are happy with this use.
2. Sign in to the My BMW or My MINI website, open your car and choose **BMW CarData**.
3. Select **Create CarData client**, then subscribe it to **CarData API**. Do this before step 5.
4. Send the client ID to the host. It is not a password.
5. The host sends you a code. Open <https://customer.bmwgroup.com/oneid/link>, sign in and enter it. It works for only a few minutes, so agree on a time. Never send the host your BMW password.
6. Drive and charge as usual for two or three days. Note the start and end time of one drive and one charge, with the odometer and battery level.
7. When the test is over, delete the CarData client in the portal. This ends the host's access.

## For the host

Use a separate database, so the test does not mix with your own cars:

```bash
npm ci && npm run build && npm run build -w @opentelematics/web
mkdir -p ~/opentelematics-bmw-test && cd ~/opentelematics-bmw-test
(umask 077; printf 'ENCRYPTION_KEY=%s\nSESSION_SECRET=%s\nHOST=127.0.0.1\nPORT=3100\nDATA_DIR=%s\n' \
  "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" "$PWD" > .env)
node --env-file=.env /path/to/opentelematics/apps/node/dist/index.js
```

1. Open <http://localhost:3100>, create an account and turn on MFA.
2. Open **BMW Setup**, paste the owner's client ID and select **Get sign-in code**.
3. Send the code to the owner and leave the page open until it says **Connected**.
4. Keep the computer awake and online for the test. Gaps are fine, but the car is not updated during them.
5. Afterwards, stop the app and delete the `opentelematics-bmw-test` folder. It holds the owner's data.

## What to check

- [ ] The sign-in works, and the car appears with the right model.
- [ ] Battery level, range, odometer and location match the car.
- [ ] Doors, windows, lock and tyre pressure match, including the left and right side.
- [ ] After a drive: the distance is right.
- [ ] While charging: the app shows it within about 40 minutes.
- [ ] A day after a charge: exact times, energy from the grid and the right battery levels.
- [ ] After a day: charges from about the last 60 days have appeared under **Charging & Receipts**, without duplicates. **BMW Setup** shows the progress and any error.
- [ ] No "limit is used up" message.

Report the model, year and country, what was wrong or missing, and any error text. **Leave out the VIN, location, client ID and codes.**
