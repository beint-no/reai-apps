# ReAI Terminal Check for Windows

Select hardware first. The simulator, offline demo and connectivity checks use dedicated test equipment or simulated data. The separate [Nets SmartPOS pilot](../../tools/terminal-check/) can move **real money** when paired with an explicitly live server. There is no ReAI checkout, accounting or fiscal integration.

## Optional hardware

- **Nets SmartPOS** requires a short-lived code from your trusted operator. Check the server, terminal, order and amount. The server owns the order, provider keys and recovery. Never enter merchant credentials on this computer. A simulator uses the same server workflow and shows **SIMULATION**.
- **Receipt printer** checks a dedicated network printer on TCP 9100. Enter its private IPv4 address and select **Check printer**. The app reads [Epson DLE EOT 1–4](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/dle_eot.html) in order and shows the status bytes. A model may lack individual sensors. A clean reading cannot prove a receipt printed. The test sends no print job, reset or drawer pulse.
- **Cash drawer** reads pin 3 through a dedicated ESC/POS Ethernet printer on TCP 9100. Disconnect external buzzers. Read with the drawer closed, manually opened and closed again. Both signal polarities are supported. No kick pulse is sent. A passing sensor check does not provide an interlock, electronic journal or approved cash register.

Use **Copy report** after a printer or drawer check to share the result and time without the printer IP. Include the printer and drawer model when sending feedback.

## Install

Requires Windows 11 25H2 or newer. Download the x64 ZIP for your PC, choose **Extract All** and open ReAI.TerminalCheck.exe. Keep the files together. The Windows build is **unsigned**. SmartScreen or workplace policy may block it. Keep security protections enabled. Use **Check for updates**, then **Restart to update**. Delete the folder to uninstall.

## Try the Nexi POS API simulator

1. Open **Nexi simulator**. Follow [Nexi’s guide](https://developer.npay.eu/nexi-pos-api/docs/getting-started/) and click **Create a simulator**. Copy the JSON containing the simulated terminal ID, username and password. Treat that block as a secret.
2. Choose **Paste JSON and connect**. Only simulation IDs matching `t-19` and eight digits are accepted. The app checks status with Nexi. Replace the clipboard contents afterwards. Keep your credentials private if you want to reconnect.
3. Select one of [21 scenarios](https://developer.npay.eu/nexi-pos-api/docs/development-and-testing/) or enter a fictional NOK amount. Try 1000.02 for instant success, 1000.03 for rejection or 1000.20 for a long wait. Nexi selects the scenario by amount.
4. Choose **Test purchase**. Inspect the total, any extra charges and the customer receipt when supplied. Choose **Confirm test** or **Cancel test**. Failures are acknowledged automatically. After a successful purchase choose **Full refund** to try a linked refund. Confirm that separately.
5. If interrupted, reconnect using the same JSON on the same machine and choose **Resume test**. A pending ID, amount, original purchase ID and decision are kept locally until resolved. Use one copy of the app per simulator. Quitting clears credentials and the in-memory receipt. No credentials go to ReAI.

The service uses the [purchase, refund, status, confirm and get operations](https://developer.npay.eu/nexi-pos-api/api/rest-api/). This is a simulator exercise for the [P300 and N950 API](https://developer.npay.eu/nexi-pos-api/docs/terminal-models/). It cannot determine whether an existing contract, acquirer or BankAxept route can be retained.

## Choose a hardware or cloud check

- **Ethernet** checks an inbound TCP connection on a dedicated test terminal. Match its configured ECR port. Examples include Verifone P400/V400m and [Nets Viking in Ethernet mode](https://support.nets.eu/nb-NO/article/how-to-setup-your-terminal-for-wireless-ecr-connection).
- **RS-232** lists serial devices without opening any ports. Compare the list before and after attaching a spare USB adapter. This locates an adapter only. An Ingenico Lane/3000 running Viking still needs Nets BAXI or supplier provisioning for Connect@Cloud.
- **Cloud connectivity** performs one certificate-checked TLS handshake from this computer to the selected API host on port 443. The provider sees your network address. No application payload or terminal ID is sent. A successful handshake does not prove terminal connectivity, credentials, pairing or availability in a market.

Cloud targets follow the provider documentation for [Nets Connect@Cloud](https://ftp3.opusdental.se/sv/Nets_Connect%40Cloud_transition_letter_2.pdf), [Nexi](https://developer.npay.eu/nexi-pos-api/api/), [Worldline integration](https://docs.instore.worldline-solutions.com/terminal-api/build-your-integration/sending-your-first-request), [Adyen test](https://docs.adyen.com/api-explorer/terminal-api/latest/overview), [Stripe](https://docs.stripe.com/api/terminal/readers), [SumUp](https://developer.sumup.com/terminal-payments/cloud-api/) and [Zettle](https://developer.zettle.com/docs/payment-integrations/reader-connect/user-guides/create-a-websocket-connection).

## Check the connection

1. Click **Run self-test**. A successful local connection checks the app on this computer only.
2. Leave any live register and terminal alone. Use a separate test device on a trusted private LAN. Note its original ECR address and port so you can restore them. Do not expose the port to the internet.
3. Choose the register IP on the network the test terminal can reach. Enter the terminal's own IPv4 address under **Terminal IP**. Both must be private addresses. Match the ECR port on the test device (1024–65535). The suggested 9600 is only an example.
4. Click **Start listening**. In the test terminal's ECR settings, point the register address at this computer and trigger a connection within 60 seconds. For compatible Norwegian setups see Verifone's [P400](https://docs.verifone.com/support-norway/p400/veiledninger/slik-kobler-du-terminalen-til-kassesystemet) or [integrated V400m](https://docs.verifone.com/support-norway/v400m-integrated/veiledninger/slik-kobler-du-terminalen-til-kassesystemet) guide.
5. Restore the original ECR settings, even if the check failed. The listener closes on a match, timeout, stop or exit. If it timed out, check both addresses, port, local network permission, device isolation and firewall rules with your network administrator.

**Connection received** means a TCP connection arrived from the expected IP. The test cannot authenticate the device or check VIM, BankAxept, acquiring or settlement. The app closes the connection without reading or sending application data, so the test terminal can still display a missing register.

## Offline demo and privacy

Enter a fictional amount in NOK, choose **Simulate purchase** and try **Lose reply**. The demo waits for a late approval or decline before allowing a new attempt. No amount goes to the terminal. Do not use a card.

The offline demo and listener require no account and keep no history. **Copy report** places the latest diagnostic including time and test addresses on the clipboard. Review before sharing.

## Updates

The app checks for updates on weekdays while idle. It verifies the SHA-256 checksum of the x64 release ZIP and installs the update on quit or when you select **Restart to update**. Use a writable folder. The Windows ZIP remains unsigned. Finish any pending simulator operation and disconnect the SmartPOS server before updating. If you have an older build without an update button, install the latest download manually once.
