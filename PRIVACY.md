# OpenHome OS — Privacy Policy

**Last updated:** December 31, 2026  
**Project:** OpenHome OS (open-source router interface for OpenWrt & companion Android app)  
**Support Contact:** developer_openhome-os@googlegroups.com

## 1. Local-First by Design
OpenHome OS runs directly on your own OpenWrt router. When you use the **Web UI** or the **Android app on your home Wi-Fi (Local LAN)**, your router settings, connected device list, Wi-Fi passwords, DNS rules, and usage history stay strictly on your own router — **zero data is sent to any OpenHome OS cloud server**.

## 2. Optional Cloud Features (Only If You Sign In)
Remote access away from home uses **optional** cloud sign-in (Google Sign-In or Email OTP) and an encrypted control-plane JSON relay:
- **Account data collected:** Your verified email address (used solely to identify your account and prevent abuse). We do **not** read your contacts, files, Drive, or other Google data.
- **Router binding data:** Random router ID, custom router display name, router model name, and a hashed relay token. Your router root password is **never** sent to or stored on OpenHome OS cloud servers — it is stored encrypted locally on your own phone using Android's secure keystore.
- **Relay traffic:** Only small encrypted JSON management requests (status checks, Wi-Fi changes, device pause/resume) pass through the relay. **Your internet browsing history, DNS queries, and personal network traffic never pass through the OpenHome OS relay.**
- **Push/Telegram alerts (opt-in):** Disabled by default. Telegram or ntfy credentials you enter are stored locally on your own router and sent only to the provider you choose.

## 3. Data Sharing & Selling
- We **never** sell, rent, or share user email addresses or device data with advertisers or third parties.
- Cloud infrastructure providers used strictly to operate the optional remote relay:
  - **Cloudflare Workers & D1** (authentication & router binding metadata)
  - **Oracle Cloud Infrastructure** (optional encrypted JSON relay routing)
  - **Google OAuth 2.0** (optional sign-in)
  - **Resend** (optional 6-digit email OTP sign-in, when enabled)

## 4. Data Retention & Deletion
- You can **unbind any router** directly inside the OpenHome OS app (**More → Manage Bound Cloud Routers**), which immediately deletes its binding and revokes its relay token.
- Session tokens expire automatically after 30 days.
- To permanently delete your cloud account and email record, email **developer_openhome-os@googlegroups.com** from the registered address and it will be removed within 7 days.

## 5. Security
- Home routers open **zero** inbound ports (outbound HTTPS only).
- Cloud relay endpoints enforce strict authentication, rate limits, daily byte caps, and a command allowlist that blocks shell execution, arbitrary file writes, and firmware upgrades.

## 6. Children's Privacy
OpenHome OS is intended for adults managing a home network and does not knowingly collect personal information from children under 13.

## 7. Changes to This Policy
Updates to this Privacy Policy will be posted in the public repository at:
https://github.com/smazumdar261-IN/openhome-os/blob/main/PRIVACY.md
