# Authentication and security

## Accounts and first login

The upstream multi-user authentication model is retained. A fresh database creates administrator `admin` with temporary password `123456`. Financial APIs, integrations and the dashboard are blocked until that password is changed. Administrators create additional users; every account has its own expenses, categories, proofs, monthly limit, source IDs and tokens.

Passwords use salted scrypt hashes. New passwords require 8-128 characters with a letter and a digit. Five failed login attempts lock that account for 15 minutes. There is no password-reset email workflow.

Every user can change their username from Account. Usernames contain 3-40 letters, digits, dots, underscores or hyphens and are unique regardless of case (enforced by a database index; a duplicate returns 409). Sessions, tokens and records follow the user ID, so a rename does not sign anyone out.

## Single sign-on (OIDC)

Administrators configure one OpenID Connect provider at `/admin/settings`: issuer, client ID, client secret, button label. Register `<public origin>/api/auth/oidc/callback` as the redirect URI and set `PUBLIC_BASE_URL` so that origin is fixed. Create a confidential client with only the Authorization Code grant (`authorization_code`) and the scopes `openid profile email`; refresh token, implicit, client credentials, password and device code grants are not used. Enabling runs discovery first and fails if the provider is unreachable or reports another issuer. The provider must sign ID tokens with an asymmetric key (RS/PS/ES/EdDSA; in Authentik, select a signing key). The issuer and its endpoints must use HTTPS, except on loopback.

While SSO is enabled `/login` shows only the SSO button. **`/login/backup` always offers the username/password form**, so a broken provider cannot lock anyone out; `POST /api/auth/login` also stays available for non-browser clients. The backup page is not an extra access control: the usual password rules and lockout apply.

An SSO identity is matched to an account only by issuer and subject, never by username or email. Existing users connect it once from Account, confirming their password. With automatic accounts on, an unknown identity gets a new standard account without a password; with it off (default) it is refused. Such accounts cannot use the backup login or disconnect SSO, so limit who can access the application at the provider before turning this on.

The flow uses the authorization code with PKCE, state and nonce, held in a signed ten-minute HttpOnly cookie. The client secret is stored in `app_secrets`, is never returned by the API, and must be entered again when the issuer changes. The issuer cannot change while accounts without a password are connected to it, because they would be locked out. Logout ends the Finbot session only, not the provider's. Disabling a user at the provider does not end an existing Finbot session (up to seven days).

If the provider breaks: sign in at `/login/backup` and turn SSO off in Admin settings.

## Sessions and authorization

Login returns a revocable JWT and stores it in an HttpOnly, SameSite=Lax browser cookie, with Secure on HTTPS. Session records support revocation. Signing material is generated in the database's app_secrets table; FINANCIAL_TRACKER_SESSION_SECRET is not used.

Browser writes pass same-origin checks and use their session cookie. REST v1 and MCP also accept Bearer login JWTs or generated integration tokens, each scoped to its owning user. Generated tokens cannot change passwords. Server page guards enforce login, password-change requirements, and administrator-only user management.

Changing a password revokes existing sessions and issues a replacement session to the caller. Logout revokes the current session and clears the cookie. Credentials are never stored in browser localStorage; only theme preference is stored there.

## Operations

Bind deliberately, use HTTPS and network restrictions for remote access, and protect database/proof files with host permissions. Back up SQLite consistently with its adjacent proofs directory. Do not commit credentials, database files, tokens or private receipts.

The integrated release retains the remote multi-user schema and its supported migrations. The earlier unpublished single-account snapshot (7930211) used a different auth schema; importing data from that prototype is a separate migration task, not an automatic account conversion. Do not point a running service at that prototype database without a backup and migration review.
