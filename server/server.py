#!/usr/bin/env python3
"""Kleiner Webserver für den Catan-Konklave-Timer, nur mit der Python-Standardbibliothek.

HTTP läuft wie bisher auf Port 8000. Zusätzlich gibt es HTTPS auf Port 8443, weil Browser
das Mikrofon und das Wachhalten des Bildschirms nur über eine sichere Verbindung erlauben.

Umgebungsvariablen:
  CATAN_HOSTS              Adressen für das Zertifikat, z. B. "192.168.1.20,timer.local"
  CATAN_CERT, CATAN_KEY    Pfade zu einem eigenen Zertifikat mit Schlüssel (PEM)
  CATAN_CERT_DIR           Ablage für das selbst erzeugte Zertifikat (Standard: ./certs)
  CATAN_HTTP_PORT          Standard 8000
  CATAN_HTTPS_PORT         Standard 8443, 0 schaltet HTTPS aus
  CATAN_PUBLIC_HTTPS_PORT  Von außen sichtbarer HTTPS-Port, falls Docker ihn umleitet
  CATAN_ROOT               Ordner mit der App (Standard: ../app)
"""
import ipaddress
import json
import os
import re
import shutil
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent
VALID_DAYS = 825  # iPhones akzeptieren keine längere Laufzeit
RENEW_SECONDS = 30 * 24 * 3600
CA_PATH = "/catan-ca.crt"
INFO_PATH = "/server-info.json"


def log(text):
    print(text, file=sys.stderr, flush=True)


# ---------- Zertifikat ----------

def wanted_hosts():
    hosts = ["localhost", "127.0.0.1", "::1"]
    for raw in re.split(r"[,\s]+", os.environ.get("CATAN_HOSTS", "")):
        host = raw.strip("[]").lower()
        if not host:
            continue
        try:
            host = str(ipaddress.ip_address(host))
        except ValueError:
            if not re.fullmatch(r"(\*\.)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?", host):
                log(f"CATAN_HOSTS: '{raw}' ist kein gültiger Name und keine IP-Adresse. Der Eintrag wird übersprungen.")
                continue
        if host not in hosts:
            hosts.append(host)
    return hosts


def san_entry(host):
    try:
        ipaddress.ip_address(host)
        return f"IP:{host}"
    except ValueError:
        return f"DNS:{host}"


def openssl(*args):
    result = subprocess.run(["openssl", *args], capture_output=True, text=True, timeout=60)
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or "openssl ist fehlgeschlagen")
    return result.stdout


def still_good(cert_dir, hosts):
    files = [cert_dir / name for name in ("server.crt", "server.key", "ca.crt", "hosts.json")]
    if not all(f.is_file() for f in files):
        return False
    try:
        known = json.loads(files[3].read_text())
        openssl("x509", "-in", str(files[0]), "-noout", "-checkend", str(RENEW_SECONDS))
    except (ValueError, RuntimeError):
        return False
    return set(hosts) <= set(known)


def create_certificate(cert_dir, hosts):
    """Erzeugt eine eigene Zertifizierungsstelle und damit das Server-Zertifikat.

    Der Schlüssel der Zertifizierungsstelle wird sofort wieder gelöscht. Wer ihr auf dem Handy
    vertraut, vertraut damit nur diesem einen Zertifikat.
    """
    cert_dir.mkdir(parents=True, exist_ok=True)
    old_umask = os.umask(0o077)
    try:
        with tempfile.TemporaryDirectory(dir=cert_dir, prefix=".neu-") as tmp_name:
            tmp = Path(tmp_name)
            conf = tmp / "openssl.cnf"
            conf.write_text(
                "[req]\ndistinguished_name=dn\nprompt=no\n"
                "[dn]\nO=Catan-Konklave-Timer\nCN=Catan-Konklave-Timer (eigener Server)\n"
                "[ca]\nbasicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign\n"
                "subjectKeyIdentifier=hash\n"
                "[leaf]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n"
                "extendedKeyUsage=serverAuth\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid\n"
                f"subjectAltName={','.join(map(san_entry, hosts))}\n")
            for name in ("ca", "server"):
                openssl("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", str(tmp / f"{name}.key"))
            openssl("req", "-x509", "-new", "-sha256", "-config", str(conf), "-extensions", "ca",
                    "-key", str(tmp / "ca.key"), "-days", str(VALID_DAYS), "-out", str(tmp / "ca.crt"))
            openssl("req", "-new", "-sha256", "-config", str(conf), "-subj", "/CN=Catan-Konklave-Timer",
                    "-key", str(tmp / "server.key"), "-out", str(tmp / "server.csr"))
            openssl("x509", "-req", "-sha256", "-in", str(tmp / "server.csr"), "-CA", str(tmp / "ca.crt"),
                    "-CAkey", str(tmp / "ca.key"), "-set_serial", "0x" + os.urandom(15).hex(),
                    "-days", str(VALID_DAYS), "-extfile", str(conf), "-extensions", "leaf",
                    "-out", str(tmp / "server.crt"))
            (tmp / "hosts.json").write_text(json.dumps(hosts))
            os.chmod(tmp / "server.key", 0o600)
            # hosts.json kommt zuletzt. Ein Abbruch dazwischen führt nur zu einem neuen Versuch.
            (cert_dir / "hosts.json").unlink(missing_ok=True)
            for name in ("server.key", "server.crt", "ca.crt", "hosts.json"):
                os.replace(tmp / name, cert_dir / name)
    finally:
        os.umask(old_umask)


def is_inside(path, folder):
    path, folder = path.resolve(), folder.resolve()
    return path == folder or folder in path.parents


def prepare_tls(root):
    """Gibt (SSL-Kontext, CA-Datei oder None) zurück."""
    cert, key = os.environ.get("CATAN_CERT"), os.environ.get("CATAN_KEY")
    if bool(cert) != bool(key):
        raise RuntimeError("CATAN_CERT und CATAN_KEY müssen zusammen gesetzt sein")
    if cert:
        cert, key, ca = Path(cert), Path(key), None
        if is_inside(key, root):
            raise RuntimeError("Der private Schlüssel darf nicht im Ordner der App liegen")
    else:
        cert_dir = Path(os.environ.get("CATAN_CERT_DIR") or HERE / "certs")
        if is_inside(cert_dir, root):
            raise RuntimeError("CATAN_CERT_DIR darf nicht im Ordner der App liegen")
        if not shutil.which("openssl"):
            raise RuntimeError("Das Programm openssl fehlt")
        hosts = wanted_hosts()
        if not still_good(cert_dir, hosts):
            create_certificate(cert_dir, hosts)
            log(f"Neues Zertifikat erzeugt für: {', '.join(hosts)}")
        cert, key, ca = cert_dir / "server.crt", cert_dir / "server.key", cert_dir / "ca.crt"
        os.chmod(key, 0o600)
        fingerprint = openssl("x509", "-in", str(ca), "-noout", "-fingerprint", "-sha256").strip().split("=")[-1]
        log(f"Fingerabdruck des Zertifikats (SHA-256): {fingerprint}")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(cert, key)
    return context, ca


# ---------- Auslieferung ----------

class Handler(SimpleHTTPRequestHandler):
    server_version = "CatanTimer"
    sys_version = ""
    protocol_version = "HTTP/1.1"
    timeout = 30
    https_port = None
    ca_file = None
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
        ".json": "application/json", ".webmanifest": "application/manifest+json",
        ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
        ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav",
        ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf",
    }

    def do_GET(self):
        self.serve(body=True)

    def do_HEAD(self):
        self.serve(body=False)

    def serve(self, body):
        path = unquote(urlsplit(self.path).path)
        if path == INFO_PATH:
            info = {"httpsPort": self.https_port, "ownCertificate": self.ca_file is not None}
            return self.send_bytes(json.dumps(info).encode(), "application/json", body)
        if path == CA_PATH and self.ca_file:
            return self.send_bytes(self.ca_file.read_bytes(), "application/x-x509-ca-cert", body)
        # Versteckte Dateien und alles außerhalb des App-Ordners bleiben unsichtbar.
        target = Path(self.translate_path(self.path))
        if "\0" in path or any(part.startswith(".") for part in path.split("/")) or not is_inside(target, Path(self.directory)):
            return self.send_error(HTTPStatus.NOT_FOUND)
        size = target.stat().st_size if target.is_file() else 0
        span = self.byte_range(size)
        if span is None:
            source = self.send_head()
            if source:
                with source:
                    if body:
                        self.copyfile(source, self.wfile)
            return None
        start, end = span
        if start > end:
            self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
            self.send_header("Content-Range", f"bytes */{size}")
            self.send_header("Content-Length", "0")
            return self.end_headers()
        with target.open("rb") as source:
            source.seek(start)
            data = source.read(end - start + 1)
        return self.send_bytes(data, self.guess_type(str(target)), body, HTTPStatus.PARTIAL_CONTENT,
                               {"Content-Range": f"bytes {start}-{end}/{size}"})

    def byte_range(self, size):
        """Safari spielt Ton nur ab, wenn der Server Teilanfragen versteht."""
        match = re.fullmatch(r"bytes=(\d{0,18})-(\d{0,18})", self.headers.get("Range", ""))
        if not size or not match or not any(match.groups()) or self.headers.get("If-Range"):
            return None
        first, last = match.groups()
        if not first:
            return (max(0, size - int(last)), size - 1) if int(last) else (1, 0)
        return int(first), min(int(last), size - 1) if last else size - 1

    def send_bytes(self, data, content_type, body, status=HTTPStatus.OK, headers=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        if body:
            self.wfile.write(data)

    def list_directory(self, path):
        self.send_error(HTTPStatus.NOT_FOUND)

    def end_headers(self):
        # Der Browser fragt immer kurz nach, ob es etwas Neues gibt. Unverändertes kostet nur ein 304.
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def log_message(self, format, *args):
        if os.environ.get("CATAN_ACCESS_LOG") == "1":
            super().log_message(format, *args)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64
    context = None

    def server_bind(self):
        if self.address_family == socket.AF_INET6:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()

    def finish_request(self, request, client_address):
        # Läuft schon im eigenen Thread. Ein langsamer Handshake hält deshalb niemanden auf.
        if self.context:
            request.settimeout(10)
            request = self.context.wrap_socket(request, server_side=True)
        try:
            super().finish_request(request, client_address)
        finally:
            if self.context:
                # wrap_socket hat die Verbindung übernommen, also muss sie auch hier enden.
                try:
                    request.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                request.close()

    def handle_error(self, request, client_address):
        # Abgebrochene Verbindungen und abgelehnte Zertifikate sind normal.
        if not isinstance(sys.exc_info()[1], (OSError, ssl.SSLError)):
            super().handle_error(request, client_address)


def make_server(port, handler, context=None):
    server_class = type("BoundServer", (Server,), {"context": context})
    try:
        return type("BoundServer6", (server_class,), {"address_family": socket.AF_INET6})(("::", port), handler)
    except OSError:
        return server_class(("0.0.0.0", port), handler)


def main():
    root = Path(os.environ.get("CATAN_ROOT") or HERE.parent / "app").resolve()
    if not (root / "index.html").is_file():
        sys.exit(f"In {root} liegt keine index.html.")
    http_port = int(os.environ.get("CATAN_HTTP_PORT") or 8000)
    https_port = int(os.environ.get("CATAN_HTTPS_PORT") or 8443)

    class AppHandler(Handler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(root), **kwargs)

    # HTTP startet zuerst und hängt nicht davon ab, ob HTTPS gelingt.
    http = make_server(http_port, AppHandler)
    threading.Thread(target=http.serve_forever, daemon=True).start()
    log(f"HTTP:  http://localhost:{http_port}")

    if https_port:
        try:
            context, ca_file = prepare_tls(root)
            https = make_server(https_port, AppHandler, context)
            AppHandler.ca_file = ca_file
            AppHandler.https_port = int(os.environ.get("CATAN_PUBLIC_HTTPS_PORT") or https_port)
            threading.Thread(target=https.serve_forever, daemon=True).start()
            log(f"HTTPS: https://localhost:{https_port}")
        except Exception as error:  # noqa: BLE001 - HTTP soll in jedem Fall weiterlaufen
            log(f"HTTPS ist nicht verfügbar: {error}. Die App läuft weiter über HTTP, dort aber ohne Sprachsteuerung.")

    stop = threading.Event()
    for name in (signal.SIGTERM, signal.SIGINT):
        signal.signal(name, lambda *_: stop.set())
    stop.wait()


if __name__ == "__main__":
    main()
