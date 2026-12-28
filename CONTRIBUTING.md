# Contributing

Thanks for helping improve Charging Summary. This is a public open-source project. Please keep the repository free of personal data.

## Ground rules

- Do not commit real names, email addresses, VINs, street addresses, spreadsheet IDs, Apps Script IDs, client IDs, client secrets, refresh tokens, or `.clasprc.json`.
- Use obvious placeholders in docs and tests: `you@example.com`, `YOUR_SPREADSHEET_ID`, `00000000-0000-0000-0000-000000000000`.
- Test fixtures must be synthetic. Copy the style of `tests/fixtures/`; never paste a real ChargeHub email or Tesla API payload.
- Keep secrets in Apps Script **Script Properties** or GitHub Actions secrets, never in source.

## Development setup

```bash
git clone https://github.com/YOUR_GITHUB_USERNAME/charging-summary-app.git
cd charging-summary-app
npm install
npm test
```

Unit tests run on Node's built-in test runner and do not need a Google account.

To push to your own Apps Script project:

```bash
cp .clasp.json.example .clasp.json
# edit .clasp.json and set YOUR_APPS_SCRIPT_ID
npx clasp login
npm run push
```

`.clasp.json` and `.clasprc.json` are gitignored.

## Adding a charging-network provider

1. Create `src/providers/<network>.js`.
2. Implement the provider interface:

   ```javascript
   var exampleProvider = {
     id: 'example-network',
     name: 'Example Network',
     isEnabled: function (config) {
       return !!(config && config.exampleNetworkEnabled);
     },
     syncSessions: function (ctx) {
       // Return an array of session objects. Do not write to the sheet here.
       return [];
     }
     // Optional:
     // syncOdometer: function (ctx) { return []; }
   };
   ```

3. Return sessions with this shape:

   | Field | Meaning |
   | --- | --- |
   | `sessionId` | Stable unique id used for deduplication |
   | `provider` | Provider `id` |
   | `startTime` | ISO timestamp |
   | `date` | `YYYY-MM-DD` |
   | `durationMin` | Number of minutes |
   | `energyKwh` | Energy delivered |
   | `activationFee` | Session / activation fee |
   | `chargingCost` | Pre-tax charging cost when available |
   | `idleFee` | Idle or parking fee |
   | `tax` | Tax amount |
   | `totalCost` | Amount paid |
   | `costPerKwh` | `totalCost / energyKwh` when energy is non-zero |
   | `stationName` | Site name |
   | `address` | Site address |
   | `sourceRef` | Gmail message id, invoice number, or API id |
   | `currency` | ISO currency code |

4. Put parsing in pure functions so Node tests can call them without Apps Script.
5. Register the provider at the bottom of the file:

   ```javascript
   if (typeof registerProvider === 'function') {
     registerProvider(exampleProvider);
   } else {
     if (typeof PENDING_PROVIDERS_ === 'undefined') PENDING_PROVIDERS_ = [];
     PENDING_PROVIDERS_.push(exampleProvider);
   }
   ```

6. Add any new Script Property keys to `src/config.js` and document them in `README.md`.
7. Add synthetic fixtures and a `tests/<network>.test.js` file.
8. Run `npm test`.

Good candidates include FLO, Electrify Canada / Electrify America, Shell Recharge, and Ivy. Prefer official APIs when they exist. If the network only emails receipts, follow the ChargeHub Gmail pattern so personal Google accounts are not blocked by short-lived OAuth refresh tokens.

## Pull request guidelines

1. Open a focused pull request against `main`.
2. Describe the user-visible change and how you tested it.
3. Keep `npm test` green.
4. Update `README.md` or `docs/` when setup steps change.
5. Do not include screenshots of a real spreadsheet, inbox, or Tesla account.
6. Maintainers may ask for fixture or privacy fixes before merge.

## Reporting bugs

Open a GitHub issue with:

- what you expected
- what happened
- redacted logs (remove tokens, VINs, emails, and spreadsheet IDs)

If you find a security issue, do not paste secrets into a public issue.
