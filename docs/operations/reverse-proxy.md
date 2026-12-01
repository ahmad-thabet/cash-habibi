# Reverse proxy and HTTPS

Cash-habibi listens on port 3000 over plain HTTP. For anything other than your own machine, put a reverse proxy in front of it and serve HTTPS only.

## Settings that must match

- `APP_ORIGIN`: the public URL, for example `https://ledger.example.com`.
- `SESSION_COOKIE_SECURE=true`: cookies are only sent over HTTPS. With plain HTTP and this set, sign-in will appear to work and then drop the session.
- Do not publish the Postgres port. Only the proxy should reach port 3000.

## Caddy

```
ledger.example.com {
  reverse_proxy localhost:3000
}
```

Caddy gets and renews the certificate on its own.

## nginx

```
server {
  listen 443 ssl;
  server_name ledger.example.com;
  # ssl_certificate and ssl_certificate_key from your certificate tool

  client_max_body_size 12m;   # attachments and imports are limited to 10 MB

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

## Checks

- `GET /healthz` returns `{"status":"ok"}` when the process is up. Use it for the proxy or container health check.
- Open the site, sign in, reload. You should stay signed in.
- Response headers should include `Strict-Transport-Security` if your proxy adds it. ledger itself does not load third-party scripts.
