# Receipt scanning (optional)

Photograph or upload a receipt and get a prefilled transaction to review. Off by default. Everything runs on your own server: the file goes from the app to a small OCR container on the same Docker network and nowhere else.

## Turn it on

1. Start the sidecar: `docker compose --profile ocr up -d --build ocr`
2. Set `RECEIPT_OCR_ENABLED=true` for the app and restart it.
3. Turn it off by setting it back to `false`. The Scan receipt button disappears and the scan route is not served.

| Variable | Default | Meaning |
| --- | --- | --- |
| `RECEIPT_OCR_ENABLED` | `false` | Master switch |
| `RECEIPT_OCR_URL` | `http://ocr:8080` | Where the sidecar listens |
| `RECEIPT_OCR_LANGS` | `eng+ara` | Tesseract language packs (English and Arabic are installed) |
| `RECEIPT_OCR_TIMEOUT_SECONDS` | `60` | Give up on one receipt after this long |

## Limits

- JPEG, PNG, WebP or PDF, up to 10 MB. PDFs: first two pages.
- One receipt at a time on the whole server. A second request waits with a "try again" message.
- Nothing is created automatically. The form opens with merchant, date, total and currency, each marked as sure or "check this". Ambiguous dates (03/04) and amounts (1.234) are flagged, never guessed. If there is no "total" line, the largest amount is offered and flagged.
- Accuracy depends on the photo. Crumpled, tilted, or handwritten receipts often fail. Arabic printed receipts work best when flat and well lit. Line items are not read.
- The original file is not stored by scanning. Save the transaction, then attach the file as usual.
- The category suggestion reuses your import rules, matched on the merchant name.
