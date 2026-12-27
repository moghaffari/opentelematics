# Hyundai, Kia & Genesis (Vehicle Data API)

OpenTelematics can read your Hyundai, Kia or Genesis through the **Vehicle Data API**, the official data service of Hyundai Motor Group. It is run through [Pleos Playground](https://developers.pleos.ai). You use your own carmaker account and your own key.

> **Status: early.** It was built from the [published documentation](https://document.pleos.ai/en/api-reference/vehicle-data-api/intro) and has **not been tested with a real car yet**. If you try it, please report what works on your model. [HYUNDAI_TESTING.md](HYUNDAI_TESTING.md) explains how.

## What you need

- A car in Europe, including Germany. The service is not offered elsewhere.
- An account with **Bluelink** (Hyundai), **Kia Connect** (Kia) or **Genesis Connected Services** (Genesis), with the car already added to it

Private owners get a key without waiting for approval. You need one key per brand.

### Read the terms first

The general Pleos Playground terms contain clauses that restrict storing data obtained from the service, and using the API in applications other than the approved one. OpenTelematics stores your car's data in your own database. Read the terms you are asked to accept and decide for yourself whether this use fits them. This is not legal advice.

## Set it up

1. Sign up at [Pleos Playground](https://developers.pleos.ai).
2. Open **Workspace > My Vehicle Data API** and choose the tab of your brand.
3. Read and accept the terms, select **Get API Key**, and sign in with your carmaker account.
4. In OpenTelematics, open **Hyundai & Kia Setup** in the sidebar, and paste the **Client ID** and **Client Secret**. The page is also for Genesis.
5. For another brand, repeat the steps with that brand's tab.

A key covers only the cars that were in your account when you created it. **After adding a car,** revoke the key, create a new one and enter it in OpenTelematics.

## What you get

| Shown | Not available |
|---|---|
| Battery level, range, mileage, location | Routes and exact drive times |
| Charging state, charge limit, battery capacity | Charging power |
| Doors, lock, hood, trunk | Windows |
| Tyre pressure, outside temperature | Trips and charges from before you connected |

Which values arrive depends on the model. Cars without a plug (petrol, full hybrid, fuel cell) get no battery or charging data.

- **Drives** are worked out from the mileage. The distance is right, but there is no route and the duration is not exact. The API also offers trip data for 7 days (ignition start, length and mileage). OpenTelematics does not use it yet, but it could give exact trips later.
- **Charging** is estimated from the battery level.
- **Location** is not requested while location logging is paused.

### Not certain yet

These points need checking on a real car:

- **Battery capacity:** its unit is not documented. The app assumes kilojoules, because the documented example (273960) then gives a plausible 76.1 kWh. If that is wrong for your car, enter the right value on the dashboard; yours is always used first.
- **Old battery data:** if the battery data is older than the last drive, the app shows no charging state and leaves the energy of that drive empty.
- **Lock:** a door reported as "closed" rather than "locked" is shown as unlocked.
- **Tyre pressure:** the conversion follows the documentation: psi as it is, kPa multiplied by 5, bar divided by 10.

## Limits

The maker documents no request limit, so OpenTelematics sets a careful one of its own. One car is updated about every **16 minutes**. Cars of the same brand share the limit, so with two cars each is updated about half as often.

Manual updates are limited to 5 a day.

## Privacy and safety

- Read-only: the app only reads and sends nothing to the car. Answers come from the maker's servers, never from the car itself.
- The Client ID, Client Secret and access token are stored encrypted (AES-GCM) and are never sent back to the browser.
- Treat the Client Secret like a password. To end the access, revoke the key in Pleos Playground.

## If it stops working

- **The setup page says the key no longer works:** keys expire, and how long they last is not documented. Create a new key and enter it. Until then, the app tries the old key again every 3 hours.
- **A car is missing:** it was probably added to your account after the key was created. Revoke the key, create a new one and enter it.
- **A value is missing:** your model may not report it.

## For developers

The code is in `packages/provider-hyundai`. It exchanges the Client ID and Secret for an access token with `POST /v1/auth/personal-token`. It then reads `GET /v1/vehicles/consent` for the list of cars, and `/batteries`, `/powertrains`, `/driving`, `/status` and `/locations` for each car.
