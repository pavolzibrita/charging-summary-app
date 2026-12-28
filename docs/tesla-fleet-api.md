# Tesla Fleet API setup

This guide connects a personal Tesla account to Charging Summary. It uses placeholders only. Keep client secrets, refresh tokens, VINs, and private keys out of Git.

Charging Summary needs Fleet API access to:

- read Supercharger / Tesla charging history
- read odometer, battery %, charge limit, and rated range

It does **not** send vehicle commands unless a wake is required. Leave `TESLA_WAKE_FOR_ODOMETER` `false` unless you want every odometer sync to wake a sleeping car. By default, `TESLA_WAKE_STALE_HOURS=72` wakes the car only when the latest odometer row is at least 3 days old.

Official references:

- [What is Fleet API?](https://developer.tesla.com/docs/fleet-api/getting-started/what-is-fleet-api)
- [Partner tokens](https://developer.tesla.com/docs/fleet-api/authentication/partner-tokens)
- [Third-party tokens](https://developer.tesla.com/docs/fleet-api/authentication/third-party-tokens)
- [Partner endpoints](https://developer.tesla.com/docs/fleet-api/endpoints/partner-endpoints)

## 1. Prepare a Tesla account

1. Sign in at [developer.tesla.com](https://developer.tesla.com) with the Tesla account that owns or can access the vehicle.
2. Confirm the account email is verified and multi-factor authentication is enabled.
3. Decide which Fleet API regions you will register:
   - North America: `https://fleet-api.prd.na.vn.cloud.tesla.com`
   - Europe: `https://fleet-api.prd.eu.vn.cloud.tesla.com`

**Home region can differ from the country you live in now.** An account created in one market may still be homed in another Fleet API region. If charging history or vehicle list calls return empty or `421` / region errors, register **both** NA and EU and set `TESLA_REGION=auto`. The script queries both regions and merges sessions by `sessionId`.

## 2. Generate the EC `prime256v1` key pair

Tesla requires a P-256 key pair so it can verify that you control the application domain.

```bash
openssl ecparam -name prime256v1 -genkey -noout -out private-key.pem
openssl ec -in private-key.pem -pubout -out public-key.pem
```

- Keep `private-key.pem` offline. Do not commit it, email it, or host it.
- Only `public-key.pem` is published.

This repository ignores `*.pem` files in `.gitignore`.

## 3. Host the public key

Tesla must be able to download the public key from:

```text
https://YOUR_DOMAIN/.well-known/appspecific/com.tesla.3p.public-key.pem
```

The file contents must be the PEM public key, including the `BEGIN PUBLIC KEY` / `END PUBLIC KEY` lines.

### Option A: GitHub Pages on a user or organization site

Tesla fetches the key from the **domain root**. A project site such as `https://YOUR_GITHUB_USERNAME.github.io/charging-summary-app/` will **not** work, because the well-known path would sit under the repository name.

Use a user/org site instead:

1. Create a public repository named `YOUR_GITHUB_USERNAME.github.io`.
2. Add this file:

   ```text
   .well-known/appspecific/com.tesla.3p.public-key.pem
   ```

3. Add an empty `.nojekyll` file at the repository root. GitHub Pages otherwise skips folders that start with a dot.
4. Enable GitHub Pages for the default branch.
5. Confirm the URL in a browser. You should see the PEM text, not a 404.

`YOUR_DOMAIN` is then `YOUR_GITHUB_USERNAME.github.io`.

### Option B: any static host with a domain root

Cloudflare Pages, Netlify, S3 + CloudFront, or a personal domain all work, as long as the well-known URL is publicly reachable over HTTPS.

## 4. Create a Tesla Developer application

1. Open [developer.tesla.com](https://developer.tesla.com) and create an application.
2. Use a unique application name. Tesla can reject names that already exist.
3. Set **Allowed Origin(s)** to your domain, for example `https://YOUR_GITHUB_USERNAME.github.io`.
4. Set **Allowed Redirect URI(s)** to a callback you control, for example `https://YOUR_GITHUB_USERNAME.github.io/callback`. The callback page can be a static HTML file; you only need to copy the `code` query parameter after login.
5. Request these scopes:
   - `openid`
   - `offline_access` (required for a refresh token)
   - `vehicle_device_data` (vehicle list, odometer, battery)
   - `vehicle_charging_cmds` (charging history)
   - `vehicle_cmds` if you plan to wake the car (`TESLA_WAKE_FOR_ODOMETER=true` or a stale-odometer wake)
6. Save the **Client ID** and **Client Secret**. Store them in a password manager, not in this repository.

## 5. Register the partner domain in NA and/or EU

Registration is per region. If you use `TESLA_REGION=auto`, complete this section twice: once with the NA audience and once with the EU audience.

### 5.1 Get a partner token

North America example:

```bash
curl --request POST \
  --header 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode 'grant_type=client_credentials' \
  --data-urlencode 'client_id=YOUR_TESLA_CLIENT_ID' \
  --data-urlencode 'client_secret=YOUR_TESLA_CLIENT_SECRET' \
  --data-urlencode 'scope=openid vehicle_device_data vehicle_charging_cmds' \
  --data-urlencode 'audience=https://fleet-api.prd.na.vn.cloud.tesla.com' \
  'https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token'
```

Copy `access_token` from the JSON response. Repeat with audience `https://fleet-api.prd.eu.vn.cloud.tesla.com` for Europe.

### 5.2 Call the register endpoint

```bash
curl --request POST \
  --header 'Content-Type: application/json' \
  --header 'Authorization: Bearer PARTNER_ACCESS_TOKEN' \
  --data '{"domain":"YOUR_GITHUB_USERNAME.github.io"}' \
  'https://fleet-api.prd.na.vn.cloud.tesla.com/api/1/partner_accounts'
```

Use the matching regional host for EU. The domain must share the root of an allowed origin and must be lowercase.

### 5.3 Confirm registration

```bash
curl --request GET \
  --header 'Authorization: Bearer PARTNER_ACCESS_TOKEN' \
  'https://fleet-api.prd.na.vn.cloud.tesla.com/api/1/partner_accounts/public_key?domain=YOUR_GITHUB_USERNAME.github.io'
```

The response should include the public key you hosted.

## 6. Run the OAuth2 authorization flow

Charging Summary runs unattended, so it needs a **refresh token** from the authorization-code flow.

### 6.1 Send the browser to Tesla

Replace the placeholders and open this URL:

```text
https://auth.tesla.com/oauth2/v3/authorize?client_id=YOUR_TESLA_CLIENT_ID&locale=en-US&prompt=login&redirect_uri=https://YOUR_GITHUB_USERNAME.github.io/callback&response_type=code&scope=openid%20offline_access%20vehicle_device_data%20vehicle_charging_cmds&state=CHANGE_ME_RANDOM_STRING
```

Sign in and approve the requested scopes.

### 6.2 Copy the authorization code

Tesla redirects to:

```text
https://YOUR_GITHUB_USERNAME.github.io/callback?code=AUTHORIZATION_CODE&state=CHANGE_ME_RANDOM_STRING
```

Copy `AUTHORIZATION_CODE`. It expires quickly.

### 6.3 Exchange the code for tokens

Use the Fleet API audience for the account home region. If you are unsure, try NA first, then EU.

```bash
curl --request POST \
  --header 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode 'grant_type=authorization_code' \
  --data-urlencode 'client_id=YOUR_TESLA_CLIENT_ID' \
  --data-urlencode 'client_secret=YOUR_TESLA_CLIENT_SECRET' \
  --data-urlencode 'code=AUTHORIZATION_CODE' \
  --data-urlencode 'audience=https://fleet-api.prd.na.vn.cloud.tesla.com' \
  --data-urlencode 'redirect_uri=https://YOUR_GITHUB_USERNAME.github.io/callback' \
  'https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token'
```

Save `refresh_token`. Tesla refresh tokens are single-use: every successful refresh returns a new refresh token. Charging Summary writes the rotated value back to Script Properties immediately.

## 7. Store values in Apps Script Script Properties

In the Apps Script editor: **Project Settings → Script Properties**.

| Property | Example value |
| --- | --- |
| `TESLA_ENABLED` | `true` |
| `TESLA_CLIENT_ID` | `YOUR_TESLA_CLIENT_ID` |
| `TESLA_CLIENT_SECRET` | `YOUR_TESLA_CLIENT_SECRET` |
| `TESLA_REFRESH_TOKEN` | `YOUR_TESLA_REFRESH_TOKEN` |
| `TESLA_REGION` | `auto` |
| `TESLA_VIN` | optional; leave empty to use the first vehicle on the account |
| `TESLA_ALLOW_WAKE` | `false` (legacy alias) |
| `TESLA_WAKE_FOR_ODOMETER` | `false` |
| `TESLA_WAKE_STALE_HOURS` | `72` |
| `DEFAULT_USABLE_PACK_KWH` | optional fallback, for example `75` |

Do not put these values in source files, the README, GitHub issues, or screenshots.

## 8. First sync

1. Run `setupSheet()` once from the Apps Script editor and approve the requested permissions.
2. Run `syncTesla()` or `syncAll()`.
3. Confirm new rows appear on **Sessions** and **Odometer**.
4. Run `installTriggers()` if you want sessions to refresh every six hours and odometer to refresh every hour.

If the vehicle is asleep, the hourly sync does not wake it while the latest odometer row is fresh. It first tries Tesla's cached vehicle-data endpoint, which does not wake the car. If the reading is missing or older than `TESLA_WAKE_STALE_HOURS`, the script wakes the car, records the attempt on `Logs`, and then reads `vehicle_data`. Set `TESLA_WAKE_STALE_HOURS=0` to disable stale wakes.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `Tesla token refresh failed` | Refresh token expired, was rotated by another tool, or the Tesla password was reset. Repeat the OAuth flow. |
| Empty charging history | Register the partner domain in the account home region. Set `TESLA_REGION=auto`. |
| Vehicle list is empty | Confirm `vehicle_device_data` was granted and the partner account is registered. |
| Odometer never updates | The car may be asleep and the latest reading may still be fresh. Check the `Logs` tab for `wake_up` rows, wait until the car is online, or lower `TESLA_WAKE_STALE_HOURS`. |
| Public key 404 | GitHub Pages project sites and Jekyll both hide `.well-known` unless you use a user/org site and `.nojekyll`. |
