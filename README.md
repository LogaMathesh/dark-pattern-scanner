# Dark Pattern Scanner

Checks an Indian shopping website for the 13 prohibited dark patterns, proves each finding with marked screenshots, and helps you send a signed complaint to the National Consumer Helpline.

[![Tests](https://github.com/LogaMathesh/dark-pattern-scanner/actions/workflows/test.yml/badge.svg)](https://github.com/LogaMathesh/dark-pattern-scanner/actions/workflows/test.yml)

### [⬇ Download for Claude Desktop](https://github.com/LogaMathesh/dark-pattern-scanner/releases/latest/download/dark-pattern-scanner.mcpb)

<img src="package/screenshots/1-proof.png" width="560" alt="A report page. A screenshot of a shopping cart has a pre-ticked donation and an unrequested protection plan boxed in red.">

*From a report on a fake shop made for testing. [See the full sample complaint](docs/sample-complaint-fake-shop.pdf).*

## Install

You need [Claude Desktop](https://claude.ai/download), and Microsoft Edge or Google Chrome.

1. Download the file above.
2. Open it. If nothing happens, open Claude Desktop, go to Settings, then Extensions, and drag the file in.
3. Click Install and choose a folder for your reports. Everything else is optional.

Claude may warn that the extension is not verified. That is because it is not signed with a paid certificate. All of its code is in this repository.

## Use

Tell Claude, in your own words:

1. **"Scan example.in for dark patterns and make the report."** This takes a few minutes.
2. **"What should I check myself?"** Always compare the findings with the live website.
3. **"Prepare the complaint."** A page opens for you to sign and send it.

You can also scan up to 10 sites in a row, or give the address of one product.

## Sign and send

<img src="package/screenshots/4-sign.png" width="560" alt="The signing page, with fields for name, city and phone, and a box to draw a signature.">

Fill in your details, sign, and read the finished PDF. Then choose one way to send it:

| | What happens | What you do |
|---|---|---|
| **Gmail** | The signed PDF is emailed from your own account | Press Send |
| **WhatsApp** | The helpline chat opens with the message written | Attach the PDF, press send |
| **Portal** | The official site opens, and the text is ready to copy | Log in, paste, upload the PDF |

- **Nothing is sent unless you press Send.** Claude cannot send it for you, even if asked.
- **Gmail needs an app password.** This is a 16-letter code from [Google](https://myaccount.google.com/apppasswords), and it needs 2-Step Verification. Try "Send a test to myself" first.
- **Email may not be the best route.** The helpline's contact page lists nch-ca@gov.in but does not say that it accepts complaints. Its website names WhatsApp and the portal as ways to complain.
- You can also call **1915** or **1800 11 4000**, 8 AM to 8 PM, except national holidays.

## What it checks

False urgency, basket sneaking, confirm shaming, forced action, subscription trap, interface interference, bait and switch, drip pricing, disguised advertisement, nagging, trick question, SaaS billing and rogue malware. These are the patterns listed in the Guidelines for Prevention and Regulation of Dark Patterns, 2023.

Each one ends as:

- **Suspected:** there is quoted evidence. This is not a legal finding.
- **Not observed:** the relevant pages were seen and nothing was found.
- **Not tested:** it could not be checked, and the report says why.

## Rules it follows

- Visits as a guest. It never logs in to a shop, orders, pays or enters your details there.
- Names itself as an automated visitor and obeys `robots.txt`. If a site refuses, it stops.
- Enters only the public pincode 110001 (New Delhi) where a shop needs one, so delivery fees may differ for you.
- Checks every quote against the saved page, so evidence cannot be invented.

[PRIVACY.md](PRIVACY.md) lists what leaves your computer.

## Limits

- Many large shops block automated visits. Those come back as "not tested".
- It checks one product per site, on the desktop website, in English and rupees.
- Subscription traps, SaaS billing and late checkout fees often need an account, so they may stay "not tested".
- Pattern definitions are paraphrased. Check the official text before any legal use.
- Some websites' terms forbid automated visits. Take legal advice before large batches or publishing results about a company.
- This is an independent project. It is not connected to the Government of India.

A complaint goes out in your name. Send only what you have checked and believe to be true.

## Other MCP apps

The server works with any app that supports MCP. You need [Node.js](https://nodejs.org) 20 or later.

**Claude Code** on macOS or Linux:

```bash
claude mcp add --scope user dark-pattern-scanner -- npx -y https://github.com/LogaMathesh/dark-pattern-scanner/releases/download/v1.1.0/dark-pattern-scanner.tgz
```

**Claude Code** on Windows:

```powershell
claude mcp add --scope user dark-pattern-scanner -- cmd /c npx -y https://github.com/LogaMathesh/dark-pattern-scanner/releases/download/v1.1.0/dark-pattern-scanner.tgz
```

**Other apps**, in their MCP settings:

```json
{
  "mcpServers": {
    "dark-pattern-scanner": {
      "command": "npx",
      "args": ["-y", "https://github.com/LogaMathesh/dark-pattern-scanner/releases/download/v1.1.0/dark-pattern-scanner.tgz"]
    }
  }
}
```

Reports go to `Documents/Dark Pattern Reports`. Set `DPS_OUTPUT_DIR` to change that.

## For developers

```bash
git clone https://github.com/LogaMathesh/dark-pattern-scanner.git
cd dark-pattern-scanner
npm install
npm run build
npm test
npm run bundle
```

Tests use fake shops and a pretend mail server on your own computer, and take about 2 minutes. `npm run bundle` creates both downloads in `release/`.

- `src/crawler/`: the visit, screenshots and proof
- `src/detectors/`: one file for each pattern
- `src/report/`: the PDF and the letter
- `src/send/`: the signing page and email
- `assets/patterns.json`: the 13 definitions

`DPS_TEST_MODE=1` allows local addresses and is for tests only. To publish a version, change it in `package.json`, `package/manifest.json` and `src/paths.ts`, then push a tag such as `v1.2.0`.

Found a wrong result? [Open an issue](https://github.com/LogaMathesh/dark-pattern-scanner/issues) with the website address and what you saw. Leave out personal details.

## Licence

[MIT](LICENSE)
