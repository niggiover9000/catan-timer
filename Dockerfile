FROM python:3.12-slim

ARG VERSION=latest
LABEL org.opencontainers.image.version=$VERSION

# openssl erzeugt beim ersten Start das Zertifikat für HTTPS.
RUN command -v openssl >/dev/null \
    || (apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*)

RUN useradd --uid 1000 --create-home catan \
    && install -d -o catan -g catan -m 700 /certs

COPY server/server.py /srv/server/server.py
COPY app/ /srv/app/

ENV CATAN_CERT_DIR=/certs PYTHONUNBUFFERED=1
VOLUME /certs
USER catan

# 8000: HTTP, 8443: HTTPS (nötig für die Sprachsteuerung am Handy)
EXPOSE 8000 8443

CMD ["python3", "/srv/server/server.py"]
