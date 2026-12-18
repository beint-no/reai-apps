# EDI Order Import

Last verified 2026-12-07 against the [ReAI Public API](https://app.reai.no/agentsapi/public), [Peppol Order syntax](https://docs.peppol.eu/poacc/upgrade-3/syntax/Order/tree/) and [GS1 EANCOM ORDERS syntax](https://www.publikationen.gs1-germany.de/Complete/eEurope_english/orders/english/core/h61.htm).

- App identity is registered in `apps.json`. The app page links to the example files for inline browser viewing.
- Browser code in `web/apps/shared/edi-orders/` reads UBL 2 Order XML and single EDIFACT ORDERS D.96A or D.01B messages. The Worker receives the extracted fields in a request body and does no file storage.
- Use shared device authorization (company-scoped). Read active customers via `GET /api/customers` and `GET /api/customers/{id}`, active products and barcodes via `GET /api/products`, and default payment terms via `GET /api/invoice-settings`.
- Review with one active customer and exactly one barcode match for each line. Send positive quantities and configured variant prices in the company currency. ReAI validates the order and resolves default VAT when a product has no configured VAT code.
- Write only to `POST /api/orders` after explicit confirmation of a signed, tenant-bound review. Check for retries and prior imports via the exact `externalReference` filter on `GET /api/orders`, then `GET /api/orders/{id}` for the order link. ReAI also enforces uniqueness if requests race. The reference is stable per ReAI customer and source purchase order number, including across input formats. The agent prompt uses the same reference so both entry points detect repeat imports.
- Use `tools/web/build.py --offline` from the repo root. Verify with the included sample files and a disposable company or a mocked Public API.
