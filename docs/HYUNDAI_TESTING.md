# Testing Hyundai, Kia and Genesis support with a real car

This support was built from the published documentation and has not run on a real car yet. Each test with a real Hyundai, Kia or Genesis shows what works. Two people can do it: the **owner** of the car, and the **host** who runs the app. One person can also be both.

## For the owner

You need a car in Europe, already added to your Bluelink, Kia Connect or Genesis Connected Services account.

**What you share:** while the test runs, the host can see your car's identification number (VIN), location, mileage and battery level. Only do this with someone you trust. The app can only read. It cannot lock, start or change anything on the car.

1. Read the Pleos Playground terms, and check that you are happy with this use. [HYUNDAI.md](HYUNDAI.md#read-the-terms-first) names the clauses to look at.
2. Sign up at <https://developers.pleos.ai>.
3. Open **Workspace > My Vehicle Data API**, choose your brand's tab, accept the terms and select **Get API Key**. Sign in with your carmaker account.
4. Enter the Client ID and Client Secret yourself, on the host's computer. **Do not send them to anyone**, and never give the host your carmaker password.
5. Drive and charge as usual for at least a week. Note the start and end time of one drive and one charge, with the mileage and battery level.
6. When the test is over, revoke the key in Pleos Playground. This ends the host's access.

## For the host

Use a separate database, so the test does not mix with your own cars:

```bash
npm ci && npm run build && npm run build -w @opentelematics/web
mkdir -p ~/opentelematics-hyundai-test && cd ~/opentelematics-hyundai-test
(umask 077; printf 'ENCRYPTION_KEY=%s\nSESSION_SECRET=%s\nHOST=127.0.0.1\nPORT=3100\nDATA_DIR=%s\n' \
  "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" "$PWD" > .env)
node --env-file=.env /path/to/opentelematics/apps/node/dist/index.js
```

1. Open <http://localhost:3100>, create an account and turn on MFA.
2. Open **Hyundai & Kia Setup** and let the owner paste the Client ID and Client Secret.
3. To test the charging alert, turn it on under **Alerts** before the car charges.
4. Keep the computer awake and online for the test. Gaps are fine, but the car is not updated during them.
5. Afterwards, stop the app and delete the `opentelematics-hyundai-test` folder. It holds the owner's data.

## What to check

- [ ] The key is accepted, and the car appears with the right name.
- [ ] Battery level, range and mileage match the car.
- [ ] The location matches, if the car reports it.
- [ ] Doors, hood and trunk match, including the left and right side of the doors.
- [ ] The lock is right, both when the car is locked and when it is closed but unlocked.
- [ ] Tyre pressures match, including the left and right side.
- [ ] The battery capacity is plausible for the model.
- [ ] After a drive: the distance is right.
- [ ] While charging: the app shows it within about 20 minutes.
- [ ] When charging is complete: the alert arrives.
- [ ] The key still works after a day.
- [ ] The key still works after a week. If it stops earlier, note when.
- [ ] No error on the setup page. If there is one, note its code.

Report the brand, model, year and country, what was wrong or missing, and any error code. For a wrong tyre pressure or capacity, give the value shown and the right one. **Leave out the Client ID, Client Secret, VIN and location.**
