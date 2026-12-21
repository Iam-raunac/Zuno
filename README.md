# Zuno · Workspace access management

**One account, different permissions in every workspace.** Zuno lets teams invite people, change their access and trace who made each change. An engineer can administer **Platform** and be a read-only viewer in **Finance** without switching accounts.

[Quick start](#quick-start) · [Architecture](#architecture) · [Permissions](#permissions) · [Data model](#data-model) · [API](#api-reference) · [Tests](#verification) · [AWS](#aws-deployment)

![Zuno workspace overview showing the current role, team size, pending invitations and directory](docs/screenshots/workspace-overview.png)

## A two-account walkthrough

Use separate browser profiles so the two accounts do not share a cookie. This is also a short acceptance test after installation.

| Step | Action | What to check |
| --- | --- | --- |
| 1 | Create a workspace as Alice. | Alice is the Owner. The directory has one entry. |
| 2 | Invite Bob as a Viewer. Copy the link before closing the dialog. | The invitation is pending. Bob is not a member yet. |
| 3 | Open the link in Bob's profile. Sign in with the invited email and accept. | Bob can read the directory. The owner sees the acceptance in Activity. |
| 4 | Try to rename the workspace as Bob. | The UI does not offer the management action. A direct API request returns `403`. |
| 5 | Promote Bob to Admin, then refresh Bob's view. | Bob can manage Members and Viewers, but cannot promote another Admin. |
| 6 | Remove Bob, then reload his directory. | Bob loses access to this workspace. His account and other memberships remain intact. |

<details>
<summary>Member directory · search by email and filter by role</summary>

![Zuno Members view with an email search, role filter and join date](docs/screenshots/members.png)

</details>

## Architecture

Zuno runs as a single Express application with a React client. PostgreSQL owns durable state. Redis counts authentication attempts; it does **not** store membership decisions or login sessions.

```mermaid
flowchart TD
    Browser["Browser · React 19"] -->|Local development| Vite["Vite · 5173"]
    Browser -->|Deployment target| Edge["Caddy · HTTPS"]
    Vite -->|API proxy| API["Express 5 · Node.js 24 · 4000"]
    Edge -->|Web and API requests| API
    API --> Static["Built client · web/dist"]
    API --> Auth["Sign-up, login and refresh"]
    API --> Team["Workspaces and access policy"]
    Auth -->|Per-IP counters| Redis[("Redis 7")]
    Auth --> ORM["Prisma 7"]
    Team --> ORM
    ORM --> DB[("PostgreSQL 16")]
```

**Development:** Vite serves the UI and forwards `/api` to Express. **Deployment:** Caddy forwards both the UI and API to Express. The browser uses one origin in either setup. Vite is not a production service.

### How a permission change travels through the API

Consider an Admin trying to promote a Viewer to Admin. The caller has enough access to open the Members screen, but not enough to grant that role.

```mermaid
sequenceDiagram
    actor Client as Admin
    participant API as Express
    participant Policy as Team policy
    participant DB as PostgreSQL
    Client->>API: PATCH member with requested role
    API->>API: Verify access JWT and validate input
    API->>DB: Read caller membership for this workspace
    DB-->>API: ADMIN
    API->>DB: Begin serializable transaction and recheck actor and target
    API->>Policy: Can this actor manage both roles?
    alt Requested role is ADMIN
        Policy-->>API: Deny
        API->>DB: Roll back
        API-->>Client: 403 Forbidden
    else Requested role is MEMBER
        Policy-->>API: Allow
        API->>DB: Update membership and append ROLE_CHANGED
        DB-->>API: Commit
        API-->>Client: 204 No Content
    end
```

The first check answers **“Can you manage this workspace?”** The second answers **“Can you make this particular change?”** Checking both the old and new role prevents an Admin from promoting a Viewer to Admin or demoting another Admin.

[Request middleware](src/middleware/workspaceAccess.ts) · [Role policy](src/workspace/teamPolicy.ts) · [Transaction handlers](src/workspace/teamRoutes.ts)

## Permissions

| Within one workspace | Owner | Admin | Member | Viewer |
| --- | :---: | :---: | :---: | :---: |
| Read workspace details and member directory | Yes | Yes | Yes | Yes |
| Rename the workspace | Yes | Yes | — | — |
| Read activity and invitation history | Yes | Yes | — | — |
| Invite, change or remove Members and Viewers | Yes | Yes | — | — |
| Invite, promote, demote or remove Admins | Yes | — | — | — |
| Assign, demote or remove an Owner | — | — | — | — |

Any signed-in user can create a new workspace. Nobody can edit their own membership through the management endpoints. Member and Viewer are separate roles with the same read permissions in the current feature set.

## Data model

The key relationship is **Membership**, not a global role on **User**. The same user can hold a different role in every workspace. The diagram shows selected fields; the [Prisma schema](prisma/schema.prisma) defines all fields, indexes and deletion rules.

```mermaid
erDiagram
    User ||--o{ Session : opens
    User ||--o{ Membership : holds
    User ||--o{ Workspace : creates
    Workspace ||--o{ Membership : contains
    Workspace ||--o{ Invitation : issues
    Workspace ||--o{ AuditEvent : records
    User {
        string id PK
        string email UK
        string passwordHash
    }
    Session {
        string id PK
        string userId FK
        string refreshTokenHash UK
        datetime expiresAt
        datetime revokedAt
    }
    Membership {
        string id PK
        string userId FK
        string workspaceId FK
        WorkspaceRole role
    }
    Workspace {
        string id PK
        string createdById FK
        string name
        string slug UK
    }
    Invitation {
        string id PK
        string workspaceId FK
        string email
        WorkspaceRole role
        string tokenHash UK
        datetime expiresAt
        datetime acceptedAt
        datetime revokedAt
    }
    AuditEvent {
        string id PK
        string workspaceId FK
        string actorEmail
        string action
        string target
        datetime createdAt
    }
```

- **One membership per pair.** A unique constraint on `(userId, workspaceId)` prevents duplicate memberships. The creator field records origin; access comes from the current membership.
- **No partial workspace.** Creation writes the workspace, its Owner membership and a `WORKSPACE_CREATED` event in one transaction.
- **Consistent invitations.** Acceptance checks the token, account email and deadline, then creates the membership, marks the invite accepted and appends an event in one transaction.
- **Concurrent edits.** Team mutations use serializable transactions. A Prisma `P2034` conflict becomes HTTP `409`. Reload the affected record before retrying.

## Sessions and invitations

| Credential | Where it lives | Lifetime and purpose |
| --- | --- | --- |
| Access JWT | React client memory | 15 minutes. Identifies the account on protected requests. |
| Refresh JWT | `HttpOnly`, `SameSite=Strict` cookie; `Secure` in production | Rotated on refresh. The database session ends seven days after login even if the cookie is renewed. |
| Invitation token | Privately shared link; only its digest is stored in PostgreSQL | Single use, 48 hours, restricted to the invited account email. |

**Login and renewal.** Passwords are hashed with bcrypt. Login creates a separate session per sign-in. On reload, the client calls `POST /api/refresh`. The API verifies the refresh JWT, checks the session and replaces the stored SHA-256 digest only if the old digest still matches. A mismatched token on an otherwise active session triggers revocation. Concurrent refreshes across tabs can require another login.

**Logout versus removal.** Logout clears the cookie and revokes the matching refresh session. An already-issued access JWT can still identify the account until expiry. Removing a membership is different: the next workspace access check reads PostgreSQL and denies access even with a valid JWT.

**Invitations.** The creator receives the raw token once. The client builds a `/#invite=…` link, reads the fragment on arrival and removes it from the address bar. Links are shared manually. Matching an account email is not proof of mailbox ownership; verified-email onboarding is not implemented.

### Authentication rate limits

[Redis middleware](src/middleware/rateLimit.ts) uses a fixed 60-second window for each action and hashed client IP. A Lua script increments the counter and sets its expiry on the first request.

| POST endpoint | Requests per IP per window |
| --- | ---: |
| `/api/signup` | 10 |
| `/api/login` | 20 |
| `/api/refresh` | 60 |

Excess requests return `429` with `Retry-After`. If configured Redis is unavailable, these endpoints return `503`. Omitting `REDIS_URL` disables the limiter in development only. Production startup requires it.

## Quick start

Use **Node.js 24**, npm, Git and Docker with Compose v2. Run commands from the repository root. If you already have the project open, skip cloning.

```bash
git clone https://github.com/Iam-raunac/Zuno.git
cd Zuno
nvm install 24
nvm use 24
npm ci
```

If you manage Node without nvm, use your installed Node 24 instead. Choose **one** database setup below.

### A. Fresh local installation

```bash
cp -n .env.example .env
docker compose -f compose.dev.yml up -d --wait
```

In the new `.env`, replace both JWT placeholders with distinct random values. Run `openssl rand -hex 32` twice locally and use one result for each key. Do not share the results. The sample database URL matches the development Compose service.

### B. Existing local PostgreSQL container

Keep your existing `.env` and database. If the container is named `team-access-db`, run:

```bash
docker start team-access-db
docker compose -f compose.dev.yml up -d --wait redis
```

Set `REDIS_URL=redis://127.0.0.1:6379` in `.env` if missing. Do not start another PostgreSQL service on port 5432. Confirm that `DATABASE_URL` points to your intended **development** database before applying migrations.

### Start both processes

**Terminal 1 · API**

```bash
npm run prisma:generate
npx prisma migrate deploy
npx prisma migrate status
npm run dev
```

**Terminal 2 · checks and web client**

```bash
nvm use 24
curl -fsS http://localhost:4000/api/health
curl -fsS http://localhost:4000/api/ready
docker compose -f compose.dev.yml exec -T redis redis-cli ping
npm run dev:web
```

Open [localhost:5173](http://localhost:5173) and try the [two-account walkthrough](#a-two-account-walkthrough). Keep Docker and both terminals running. On later starts, keep the existing environment and database; rerun migrations when the checked-out revision includes new ones.

| Check | Expected | What it actually proves |
| --- | --- | --- |
| `GET /api/health` | `{"status":"ok"}` | Express responds. |
| `GET /api/ready` | `{"status":"ready"}` | PostgreSQL answers `SELECT 1`. This does not check Redis or migration history. |
| Redis CLI | `PONG` | Redis responds inside its container. Use a login to exercise the API connection. |

<details>
<summary>Environment variables and operating modes</summary>

| Variable | Consumer | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Prisma and API | PostgreSQL connection string. Production Compose constructs it for the internal database. |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | API | Separate signing keys. Production requires distinct values of at least 32 characters each. |
| `REDIS_URL` | API | Local host URL above; Compose uses the internal service name in production. |
| `PORT` | API | Defaults to 4000. Update the [Vite proxy](web/vite.config.mts) if changing it. |
| `NODE_ENV` | API | The runtime image sets `production`; use HTTPS for production cookies. |
| `TRUST_PROXY` | Express | Set to `1` only with a single trusted proxy and no direct public access to Express. |
| `TEST_DATABASE_URL` | Integration tests | Dedicated database with path `/zuno_test`. Never use application data. |
| `ZUNO_DOMAIN`, `POSTGRES_PASSWORD` | Production Compose | DNS hostname and a separate random database password. See the deployment runbook. |

Keep real values out of Git. The committed [.env.example](.env.example) is a development template, not a deployment configuration.

</details>

## API reference

Use the **`/api` prefix** for the paths below. Send JSON request bodies with `Content-Type: application/json`. Protected routes require `Authorization: Bearer <access-token>`. The API also accepts unprefixed paths for older clients.

| Method and path | Caller | Success |
| --- | --- | --- |
| `GET /health` · `GET /ready` | Public | `200` liveness or database readiness |
| `POST /signup` | Public | `201` user ID, email and creation time |
| `POST /login` | Public | `200` access token and refresh cookie |
| `POST /refresh` | Refresh cookie | `200` new access token and rotated cookie |
| `POST /logout` | Cookie if present | `204` clear cookie and revoke matching session |
| `GET /me` | Signed in | `200` current user |
| `GET /workspaces` | Signed in | `200` caller's workspaces and roles |
| `POST /workspaces` | Signed in | `201` new workspace with Owner membership |
| `POST /invitations/accept` | Invited user | `201` workspace ID |

The following paths are relative to **`/api/workspaces/:workspaceId`**. A manager is an Owner or Admin, subject to the [target-role rules](#permissions).

| Method | Suffix | Caller | Result |
| --- | --- | --- | --- |
| `GET` | None | Any workspace member | Details, current role and member count |
| `PATCH` | None | Manager | Rename with `{"name":"Platform"}` |
| `GET` | `/members` | Any workspace member | Directory with membership IDs |
| `PATCH` | `/members/:membershipId` | Eligible manager | Change role with `{"role":"MEMBER"}` · `204` |
| `DELETE` | `/members/:membershipId` | Eligible manager | Remove access · `204` |
| `GET` | `/invitations` | Manager | Latest 100 invitations, without tokens |
| `POST` | `/invitations` | Eligible manager | Create invitation · `201`, includes one-time token |
| `DELETE` | `/invitations/:invitationId` | Eligible manager | Revoke invitation · `204` |
| `GET` | `/activity` | Manager | Latest 100 events, newest first |

**Input rules:** Signup and login take `email` and `password`. Signup requires at least 8 characters and at most 72 UTF-8 bytes. Workspace names are 2–80 characters after trimming. Accept an invite with `{"token":"<invitation-token>"}`. Use the directory's **membership ID**, not the user's account ID, when changing access.

<details>
<summary>Example: create a Viewer invitation and interpret errors</summary>

With a valid manager token and workspace ID already in your shell, this creates a local test invitation. The response contains a private token; do not paste it into logs or issue reports.

```bash
curl -sS -X POST "http://localhost:4000/api/workspaces/$WORKSPACE_ID/invitations" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"email":"bob@example.test","role":"VIEWER"}'
```

| HTTP status | Example | Next action |
| --- | --- | --- |
| `400` / `413` | Invalid fields or JSON body over 1 MB | Check the payload. |
| `401` | Expired access token | Refresh once. Sign in if refresh fails. |
| `403` | Wrong invite email or insufficient workspace role | Check the signed-in account and membership. |
| `404` | Expired, revoked or consumed invitation | Request a new invitation if needed. |
| `409` | Pending invitation, existing member or write conflict | Reload the affected list before retrying. |
| `429` | Authentication limit reached | Respect `Retry-After`. |
| `503` | Database readiness failure or unavailable rate limiter | Check PostgreSQL and Redis separately. |

</details>

## Verification

Run these checks after generating Prisma Client:

```bash
npm run typecheck
npm test
npm run build
npm run build:web
```

To preview the compiled app, stop the development API on port 4000 and run `npm start`. Express serves the built web client at [localhost:4000](http://localhost:4000).

| Suite | What it exercises |
| --- | --- |
| [Policy tests](tests/teamPolicy.test.ts) and [role hierarchy](tests/workspaceAccess.test.ts) | Owner protection, Admin restrictions, role thresholds and same-second refresh token uniqueness |
| [Health](tests/health.test.ts) and [slug tests](tests/workspaceSlug.test.ts) | Process liveness, whitespace normalization and unique workspace slugs |
| [Integration tests](tests/team.integration.test.ts) | Real API requests, invitation misuse, cross-workspace denial, role changes, access removal, activity, refresh, logout and optional Redis limits |

<details>
<summary>Run integration tests locally against isolated services</summary>

Provision a separate PostgreSQL database named `zuno_test` and an isolated Redis instance. Set `TEST_DATABASE_URL` and `TEST_REDIS_URL` in this terminal to their respective test URLs. Use the following commands only after confirming both point to disposable test services.

```bash
DATABASE_URL="${TEST_DATABASE_URL:?Set the isolated zuno_test URL}" npx prisma migrate deploy
REDIS_URL="${TEST_REDIS_URL:?Set the test Redis URL}" npm run test:integration
```

The first command targets only the test database for migrations. The suite reads `TEST_DATABASE_URL` and checks the database name. The Redis test deliberately reaches the login limit, so sharing Redis with a development server may temporarily block local sign-ins.

</details>

**Continuous integration.** [Verify Zuno](.github/workflows/verify.yml) runs on pushes and pull requests. It provisions PostgreSQL and Redis, installs locked dependencies, generates Prisma Client, applies migrations, runs both test suites and builds the backend and frontend. It does not publish images or deploy to AWS.

## AWS deployment

**Deployment target, not a live service:** one EC2 host running [Docker Compose](compose.prod.yml). The [multi-stage Dockerfile](Dockerfile) separates the migration toolchain from the runtime image. The runtime serves the built dashboard and API as a non-root user.

```mermaid
flowchart TD
    Public["Browser"] -->|Ports 80 and 443| Caddy
    subgraph EC2["Single EC2 instance"]
        subgraph Edge["Edge network"]
            Caddy["Caddy · TLS termination"] --> App["Zuno · port 4000"]
        end
        subgraph Data["Internal data network"]
            PG[("PostgreSQL")]
            R[("Redis")]
            Job["One-off migration job"] --> PG
        end
        App --> PG
        App --> R
        PG --> Volume["Persistent pgdata volume"]
    end
```

1. **Prepare:** confirm the region, monthly budget, hostname, DNS, backups and production secrets. Review dependency audit findings before public exposure.
2. **Release:** start the data services, apply migrations with the separate job, then start the application and Caddy. A Git push alone does not do this.
3. **Verify:** check HTTPS, readiness, authentication and the two-account walkthrough. Confirm that ports 4000, 5432 and 6379 are not publicly reachable.
4. **Recover:** retain an encrypted off-host database backup and test restores. One host is a single point of failure; a persistent volume is not a backup.

**[Read the EC2 runbook →](docs/deployment/aws-ec2.md)** for Compose commands, DNS, backup, rollback and teardown instructions.

## Repository guide

| Start here | Responsibility |
| --- | --- |
| [API entry point](src/index.ts) · [Express app](src/app.ts) | Environment checks, shutdown, middleware, routing and static assets |
| [React client](web/src/main.tsx) · [Styles](web/src/styles.css) | Sign-in, workspace selection, directory, invitations and activity |
| [Auth controller](src/controllers/auth.controller.ts) · [Tokens](src/utils/tokens.ts) | Login, rotation, revocation and token verification |
| [Workspace controller](src/controllers/workspace.controller.ts) · [Team operations](src/workspace/teamRoutes.ts) | Workspace lifecycle, membership, invitation and audit transactions |
| [Middleware](src/middleware/) · [Input schemas](src/schemas/) | Identity, workspace access, rate limiting, validation and errors |
| [Migrations](prisma/migrations/) · [Development services](compose.dev.yml) | Database evolution and local dependencies |
| [Implementation notes](docs/notes/zuno-t2.md) | Design rationale and interview discussion points |

## Troubleshooting

| Symptom | Check first |
| --- | --- |
| Prisma `P1001` | Run `docker ps`. Verify the database host and port without sharing the connection string. |
| TypeScript cannot find a Prisma model | Regenerate the client with `npm run prisma:generate`. Applying a migration and generating TypeScript types are separate steps. |
| Port 5432 is already in use | Run only the Redis service if another local database already owns the port. |
| Browser cannot reach the API | Check port 4000 and the Vite proxy. During development open the UI on 5173. |
| Readiness passes but login returns `503` | Readiness probes PostgreSQL only. Check Redis and the API's `REDIS_URL`. |

## Current limits

Zuno currently targets small teams. The client loads the full member directory; invitations and events are limited to the latest 100 records each. Activity is an operational history, not a tamper-proof compliance archive. Verified email, invitation delivery, password recovery, SSO and ownership transfer are not implemented. Use controlled test accounts until the identity and recovery flows meet your deployment requirements.
