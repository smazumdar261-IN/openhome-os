# Security Policy

Thank you for helping keep **OpenHome OS** and its users safe.

## Supported Versions

Only the latest commit / release on the `main` branch is actively maintained with security fixes.

## Reporting a Vulnerability

Please **do not** disclose security vulnerabilities in public GitHub issues.

- Use GitHub **Private Vulnerability Reporting** (**Security → Advisories → Report a vulnerability**) once enabled on this repository.
- Include the affected file/path, OpenWrt version, reproduction steps (with any secrets, passwords, MACs, and public IPs redacted), and impact.

## Known Design Notes

- **OTA Updates:** Currently pull from GitHub `main` when `auto_update` is enabled in `/etc/openhome_update.conf`. Cryptographic verification (`usign` signed releases) is planned on the roadmap; users who prefer manual updates can disable `auto_update` in **System → Updates**.
- **Mesh Pairing:** Uses a 6-digit PIN with rate limiting (5 wrong attempts → 5-minute lockout). For best security on untrusted networks, use HTTPS or keep pairing strictly on a trusted wired/private LAN.
- **Privacy Redaction:** Diagnostic reports scrub secrets, MAC tails, public/CGNAT IPv4, IPv6, and learned SSIDs/hostnames — always skim output once before posting publicly.
