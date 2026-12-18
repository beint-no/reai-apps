---
title: "Terminal Check for Mac & Windows"
seoTitle: "ReAI Terminal Check for Mac and Windows"
description: Test whether a dedicated payment terminal can reach a register over the local network. Try a simulated checkout without taking card payments.
summary: Try Nexi’s online simulator, check register connectivity or rehearse a checkout offline.
industry: payments
appId: terminal-check
sourcePath: apple/terminal-check
highlights:
  - "NOK purchases and refunds on the Nexi SmartPOS simulator"
  - "Local self-test without a terminal or account"
  - "One-minute connection check from the expected terminal IP address"
  - "Offline checkout demo with approval, decline and a lost reply"
windowsAppId: terminal-check-windows
windowsSourcePath: windows/terminal-check
---

## Try a test purchase

Select **Nexi simulator** and [create a simulator at Nexi](https://developer.npay.eu/nexi-pos-api/docs/getting-started/). Copy the simulator JSON and click **Paste JSON and connect**. Keep this block private. Pick a scenario, choose **Test purchase** and review the result. Confirm or cancel the test. Try **Full refund** after confirming a purchase.

In simulator mode the app sends test requests directly to Nexi and keeps credentials in memory. It saves unfinished test details locally so you can resume with the same simulator. **RS-232** lists serial ports without opening them. **Cloud connectivity** checks secure network access to a selected provider. Neither check identifies or pairs hardware.

## Before connecting a test terminal

Choose hardware from the menu or start with **Run self-test**. You do not need a ReAI account. Ethernet and serial checks test connectivity only.

**Nets SmartPOS** is a separate pilot for P300 and N950. A trusted [register server](https://github.com/beint-no/reai-apps/tree/main/tools/terminal-check) stages each order. A paired live terminal can charge or refund real money. Start with a simulator. The pilot does not register sales in ReAI.

**Receipt printer** checks a dedicated network printer on TCP 9100. Choose **Check printer** to read the cover, cutter and paper sensors supported by your ESC/POS printer. No paper is used.

**Cash drawer** checks a dedicated Ethernet printer’s drawer sensor. It cannot block sales or record drawer openings.

## Test the register address

Choose **Ethernet**. Use only a dedicated test terminal that connects to a register over TCP. Save its original register (ECR) settings. Choose the computer’s local address, enter the terminal’s IP address and match the ECR port. Click **Start listening** and point the test terminal at the selected register address and port. Restore the settings afterwards.

The app closes the connection immediately. The terminal can still report a missing register. **Copy report** includes the test addresses and port. Review these before sharing.
