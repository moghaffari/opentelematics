# BMW & MINI (BMW CarData)

OpenTelematics can read your BMW or MINI through **BMW CarData**, BMW's own free data service for owners. You use your own BMW account and your own client ID.

> **Status: early.** It was built from BMW's published documentation. Live values have worked on one real car (a 2020 530e); the charging history has not been confirmed yet. If you try it, please report what works on your model. [BMW_TESTING.md](BMW_TESTING.md) explains how.

## What you need

- A car in a market BMW CarData supports (mainly the EU), with an active SIM and ConnectedDrive contract
- To be the car's **main (primary) user** in the My BMW or My MINI app

BMW describes the service as free for personal use. Read BMW's own terms in your customer portal before connecting.

## Set it up

1. Sign in to the My BMW or My MINI website, open your car and choose **BMW CarData**.
2. Select **Create CarData client**, then subscribe the client to **CarData API**. Do this before signing in below, or the sign-in will not work. OpenTelematics does not use the streaming service.
3. In OpenTelematics, open **BMW Setup**, paste the client ID and select **Get sign-in code**.
4. Open BMW's page from there, sign in and confirm the code. Your cars appear by themselves.

## What you get

| Shown | Not available |
|---|---|
| Charge, range, odometer, location | Routes and exact drive times |
| Charging status, power and limit | Speed |
| Plug, doors, windows, boot, bonnet, lock | Inside and outside temperature |
| Tyre pressure | Software version |

Which values arrive, and how often, depends on the model.

- **Drives** are worked out from the odometer. The distance is right, but the duration is unknown and there is no route. Some cars only report after a trip, which can place a drive a little too late.
- **Charging** is approximate at first. Once a day, BMW's own charging records replace those sessions with exact times and the energy drawn from the grid. The energy that reached the battery is estimated from its level and size.
- **Past charges** from the last 12 months are added after connecting, newest first. This takes about three days or more, because of BMW's request limit. **BMW Setup** shows how far it has come and any error. **Import charges now** reads the next 30 days at once, or new charges when the past is complete. It counts toward the 4 imports a day. **Refresh** on the dashboard does not import charges.
- **Cost** is based on the energy drawn from the grid, which is what you pay for. It includes charging losses, so it is a little higher than the same charge on a brand that reports only battery energy. Past charges use your current tariffs, and also count in your statistics and tax report. A cost you typed in is never changed.

## Limits

BMW allows **50 requests a day per account**, reset at 00:00 UTC. OpenTelematics keeps 10 in reserve (for setup, manual updates and up to 4 charging history requests) and spreads the rest over the day:

| Cars | Updated about every |
|---|---|
| 1 | 36 minutes |
| 2 | 72 minutes |
| 3 | 108 minutes |

Manual updates and **Sync cars** are limited to 5 a day each. Other apps using the same BMW account share the 50 requests.

## Privacy and safety

- Read-only: the app asks for `cardata:api:read` and sends nothing to the car. It reads from BMW's servers, so it never wakes the car.
- It saves one list of requested fields, which BMW calls a container, in your CarData account under the name `OpenTelematics v1`.
- Tokens are stored encrypted.

## If it stops working

- **"Sign in again":** BMW ends a sign-in after two weeks without renewal, for example when your server was off. Get a new code on the BMW Setup page.
- **"Limit is used up":** wait until 00:00 UTC. Check whether another app uses the same account.
- **Access refused after you approved it:** check that the client is subscribed to CarData API, then get a new code.
- **No car found:** you must be the main user, not a secondary one.
