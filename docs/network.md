# Proxies and company certificates

Kete Code reads the usual environment variables. Set them where `kete` starts:

```sh
export HTTPS_PROXY=http://user:password@proxy.example.com:8080
export NO_PROXY=git.example.com,.internal.example.com
export NODE_EXTRA_CA_CERTS=/etc/ssl/company-ca.pem
```

| Variable | Use |
| --- | --- |
| `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY` | the proxy for outgoing requests (lowercase works too) |
| `NO_PROXY` | hosts to reach directly, separated by commas; this computer is always included |
| `NODE_EXTRA_CA_CERTS` | a PEM file with your company's CA, trusted in addition to the built-in ones |
| `SSL_CERT_FILE` | the same, for setups that already use it |

**The background service** keeps the environment it started with. Give it its own settings, then restart it:

```sh
kete service set env HTTPS_PROXY http://proxy.example.com:8080
kete service set env NODE_EXTRA_CA_CERTS /etc/ssl/company-ca.pem
kete service restart
```

**VS Code** passes on the environment it was started with; VS Code's own `http.proxy` setting isn't used.

## When it doesn't work

- **"The certificate of … isn't trusted"**: the proxy re-signs traffic with a CA Kete Code doesn't know. Ask your IT
  team for its PEM file and set `NODE_EXTRA_CA_CERTS`. A wrong path gives the same error, without a warning.
- **"Can't reach …"**: check `HTTPS_PROXY`, and that `NO_PROXY` doesn't list the host.
- Kete Code has no setting that turns certificate checks off.
- Commands the agent runs see the same variables, so a password in the proxy address is visible to them.
