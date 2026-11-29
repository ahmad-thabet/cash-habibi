# Optional receipt OCR sidecar (#119). Runs Tesseract on this host only; it has no outbound need and is not published.
FROM alpine:3.20
RUN apk add --no-cache python3 tesseract-ocr tesseract-ocr-data-eng tesseract-ocr-data-ara poppler-utils \
 && adduser -D -u 10001 ocr
COPY server.py /server.py
USER ocr
EXPOSE 8080
CMD ["python3", "/server.py"]
