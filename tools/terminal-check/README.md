# Nets SmartPOS pilot for Terminal Check

Use the native **Nexi simulator** option for a quick test without a server. This separate pilot exercises a server-managed order from a paired Mac or Windows PC. It targets [P300 and N950 running Npay](https://developer.npay.eu/nexi-pos-api/docs/terminal-models/). [Nets Norway lists BankAxept](https://payments.nets.eu/nb-NO/smartpos). Verify the merchant agreement, software and terminal provisioning with the supplier. The [API](https://developer.npay.eu/nexi-pos-api/api/rest-api/) reports the actual route in `payment_method_details.card_scheme`. A co-branded card may use Visa. This program cannot force BankAxept. A simulator cannot verify routing or settlement.

**A live pairing can take or refund money.** Use simulated orders first. This pilot has no ReAI order, fiscal receipt, electronic journal, accounting or settlement integration. It uses manual order staging and operator attestation. It is unsuitable for unattended or retail rollout. The native apps do not need provider keys. Direct simulator credentials work only with simulator IDs.

## Set up a simulator register

1. Create a [dedicated simulator](https://developer.npay.eu/nexi-pos-api/docs/getting-started/). Keep its JSON private. Use a trusted POSIX server with uv, an unprivileged service user and a private encrypted local disk. Keep the SQLite file and backups outside the repository and web root. They include order references, masked receipt text and token hashes. Use one database and one service per dedicated terminal. Never run two hosts against the same terminal.
2. Set `NEXI_POS_USERNAME` and `NEXI_POS_PASSWORD` for the service through your secret manager. Use the simulator's username and password only. From this directory run the following, substituting the simulator ID. The first command runs once.

   ```sh
   ./smartpos.py /private/till.db init "$SIMULATOR_ID"
   ./smartpos.py /private/till.db serve
   ```

3. The service listens only on 127.0.0.1 port 8765. Use an authenticated private network and a TLS reverse proxy with a trusted certificate on port 443. Forward only POST /v1/terminal, preserving Authorization and Content-Type. Disable request and response logging, caching and automatic POST retries. Rate-limit requests. Allow outbound HTTPS to api.npay.eu. Keep the host clock synchronized.
4. From a private shell on that host, stage an order in integer øre and issue a code with the proxy's DNS name. Use unique non-personal references. This example requests the simulator's instant approval.

   ```sh
   ./smartpos.py /private/till.db purchase DEMO-1 100002
   ./smartpos.py /private/till.db pair till.example.org
   ```

5. Choose **Nets SmartPOS** in Terminal Check. Enter the code securely and clear the clipboard if used. Treat it as a password. It authorizes actions on the staged orders for one terminal for an hour. Pairing again invalidates the old code. Switching hardware or disconnecting clears it from the app. Use `revoke` to end access immediately on the server.
6. Verify **SIMULATION**, terminal ID, operation, amount and reference. Start the simulation. Review both receipt sections. In a test, simulate recording the order and issuing the receipt before checking the box and confirming. Wait for the committed result. To test a full linked refund, stage it on the server, then refresh in the app.

   ```sh
   ./smartpos.py /private/till.db status
   ./smartpos.py /private/till.db refund RETURN-1 DEMO-1
   ./smartpos.py /private/till.db revoke
   ```

   Run the last command after finishing the refund. Only one unresolved order is allowed. A refund requires a committed purchase in this database. Only one successful full refund per purchase is permitted. Partial approvals, cashback, signature, tips, surcharges and DCC require separate handling. Cancel unsupported attempts.

## Recovery and review

- The server persists an external ID before sending money requests. It stores the operator decision before confirmation. Refresh or re-pair after a lost response. The worker looks up pending IDs and retries saved decisions across restarts. It never starts a second purchase. A cancellation before dispatch stays local. After dispatch it confirms failure with Nexi.
- If the purchase never arrived, the pending ID can still be cancelled. If the cash register already recorded the sale, reconcile it before any cancellation. Do not abandon the database or restage a sale under another reference. An authorization awaiting review needs an operator to complete or cancel it. Monitor unresolved orders with `status` and compare with the provider before closing the till.
- The successful decision requests a zero-second commit window. A transient CONFIRMED response can still occur. A paid or refunded result requires a matching COMMITTED transaction, amount, currency, type and scheme. Discrepancies keep the till blocked. A committed transaction still needs settlement reconciliation.
- For review, exercise scenarios 1000.02, 1000.03, 1000.17 and 1000.20. Disconnect after dispatch and again after confirming. Reconnect and compare the IDs in `status`. Check that a duplicate reference, a second outstanding order, a second refund and a revoked pairing are refused.

## Before a physical trial

Complete [Nexi onboarding](https://developer.npay.eu/nexi-pos-api/docs/onboarding/) and agree on a test device, authorized transactions and receipt delivery. Physical t-00 IDs use a separate database and require the explicit serve flag `--live`. Keep [production keys on the server](https://developer.npay.eu/nexi-pos-api/api/#security-and-compliance). Do not use retail traffic for testing. Verify actual BankAxept routing, failure receipts including PIN retry text, recovery during outages and refunds against settlement. Before rollout integrate the authoritative POS, printer and journal, replace shared pairing with operator accountability, test restart and restore procedures and review PCI scope and receipt retention. See [transactional reliability](https://developer.npay.eu/nexi-pos-api/docs/concepts/transactional-reliability/).

## Drawer hardware is independent

The optional drawer check sends [Epson DLE EOT 1](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/dle_eot.html) to one dedicated private printer. Check pin 3 feedback with the drawer closed, opened manually and closed again. Subsequent reads show the last sample only. An invalid response, offline printer, changed address or timeout requires recalibration. Never use this screen as a checkout interlock.

For an integrated Norwegian till, see [Skatteetaten's guidance](https://www.skatteetaten.no/bedrift-og-organisasjon/starte-og-drive/rutiner-regnskap-og-kassasystem/kassasystem/sporsmal-og-svar-om-nye-kassasystemer/). Plan for a dedicated drawer per applicable cash point, a fresh closed signal before registration across every client, blocking on lost feedback, protected logging of openings and no-sale counts in X/Z reports. Coordinate printing and opening through a single owner. Document the system and update the product declaration before offering a drawer-enabled version.
