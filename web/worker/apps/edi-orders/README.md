# ReAI EDI Order Import pilot

Open [EDI Order Import](https://apps.reai.no/app/edi-orders/), connect to ReAI and approve access to a test company with customer and product read access and invoice read/write access.

1. Choose one EHF/Peppol Order XML file or EDIFACT ORDERS file and select **Read order**. The page also offers synthetic examples of both formats. To save an example in a test company, add a customer and a priced product whose barcode is `9520000000029`.
2. Use the buyer details, including the GLN when present, to find and select the corresponding ReAI customer. The pilot lets you search by customer name or Norwegian organization number. For GLN-only files, use your own buyer-to-customer mapping.
3. Select **Review order**. Each ordered GTIN must match exactly one active ReAI variant barcode. If a barcode is missing or ambiguous, resolve it in ReAI first.
4. Check the company, customer, lines, quantities and catalog prices. Select **Create order in ReAI**, then open the order to verify it. Resubmitting the same purchase order number for the same customer opens the order that was already imported.

The pilot reads original EHF/Peppol UBL orders and common EDIFACT D.96A or D.01B ORDERS variants with GTINs and piece quantities. It accepts one order at a time, up to 25 lines, in the company's currency. The original order number is kept in the ReAI order's internal comment. ReAI catalog prices, rather than the incoming prices, are applied. Check discounts and delivery details against the original file before fulfillment or invoicing.

Upload files saved from email or exported by your EDI service. Mailbox monitoring, Peppol/EDI network receipt and outbound EDI messages are outside this pilot. Use the regular ReAI order workflow for confirmations, packing slips and invoicing.

The app is [MIT-licensed](../../../../LICENSE). The [file parsing and sample files](../../../apps/shared/edi-orders/) live alongside the web app assets.
