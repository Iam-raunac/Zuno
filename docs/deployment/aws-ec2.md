# AWS deployment — single EC2 host

## Before creating anything

Confirm AWS account access, region, acceptable **monthly budget**, and a domain or subdomain you control. Estimate EC2, public IPv4, EBS, snapshots, DNS/domain and data transfer in the [AWS Pricing Calculator](https://calculator.aws/). Set [AWS Billing alerts](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html); alerts can lag and are not a hard cap. Do not rely on free-tier assumptions.

This deployment runs Caddy, Express/React, PostgreSQL and Redis on one instance. Plan enough disk and memory to **build** the image (start with 2 vCPUs and 4 GiB RAM for an on-host build, then measure). Data lives on the instance's EBS-backed Docker volume. A host failure or maintenance can cause downtime. The deployment does not require RDS, ElastiCache, an ALB, or a Kubernetes cluster.

## Provision and connect

1. In the approved region, launch an Ubuntu LTS EC2 instance with encrypted gp3 storage, a public subnet and a stable public IPv4 address. If you allocate an Elastic IP, include it in the estimate and release it during teardown.
2. Allow inbound TCP 80/443 for public HTTP/HTTPS. Prefer [Session Manager](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html) with the appropriate role and prerequisites. If using SSH, allow TCP 22 only from your current IP and keep the key on your Mac. Do not add public rules for 4000, 5432 or 6379. See [EC2 security-group examples](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/security-group-rules-reference.html).
3. Point your domain's A record to the public IP. Only publish an AAAA record if IPv6 is configured and reachable. Check DNS before expecting HTTPS.
4. Install [Docker Engine and Compose on Ubuntu](https://docs.docker.com/engine/install/ubuntu/), then verify `docker version` and `docker compose version`. Use `sudo` if your deployment account is not authorized to access the Docker socket.
5. Clone the reviewed branch that **you pushed**. For a private repo use your approved read-only Git access or transfer a clean source archive; never copy your Mac's `.env` to EC2. Do not commit secrets.

## Configure and deploy

In the EC2 project directory:

```bash
umask 077
{
  printf 'ZUNO_DOMAIN=\n'
  printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  printf 'JWT_ACCESS_SECRET=%s\n' "$(openssl rand -hex 48)"
  printf 'JWT_REFRESH_SECRET=%s\n' "$(openssl rand -hex 48)"
} > .env.production.new
```

Edit the hostname in `.env.production.new`. For a first deployment only, move it to `.env.production`. **Never overwrite an active environment file during a normal release.** The database password is initialized when the volume is first created; editing the variable does not rotate it on an existing volume. Use a fresh isolated database for the first deploy unless a reviewed migration/import plan exists.

```bash
docker compose --env-file .env.production -f compose.prod.yml config --quiet
docker compose --env-file .env.production -f compose.prod.yml up -d --wait postgres redis
docker compose --env-file .env.production -f compose.prod.yml run --rm --build migrate
docker compose --env-file .env.production -f compose.prod.yml up -d --build --wait app caddy
docker compose --env-file .env.production -f compose.prod.yml ps
```

Caddy obtains HTTPS certificates when public DNS and ports are correct. Test from your Mac after issuance:

```bash
curl -fsS https://YOUR_DOMAIN/api/health
curl -fsS https://YOUR_DOMAIN/api/ready
```

Open the domain, verify sign-in, create a demo workspace, then test invite acceptance and member removal in separate browser profiles. Verify cookies are Secure and that ports for the database, Redis and Express are not publicly exposed. Record the deployed Git SHA. If HTTPS fails, inspect Caddy logs and correct DNS/inbound access; do not disable Secure cookies.

## Updates, backups and recovery

- Before every migration, take a database dump and keep an encrypted off-host copy. For example (on the instance):

  ```bash
  umask 077
  docker compose --env-file .env.production -f compose.prod.yml exec -T postgres pg_dump -U zuno -Fc zuno > "zuno-$(date -u +%Y%m%dT%H%M%SZ).dump"
  ```

- Verify backups by restoring into an **isolated** PostgreSQL instance. Configure retention and EBS snapshots for your needs. Back up production secrets separately using an approved secrets store.
- For updates, review the commit and migration, back up, deploy the migration, rebuild/restart application services and rerun smoke checks. Stop on a failed migration. App rollback to the prior revision is safe only when the database change remains compatible; do not blindly reset the database.
- For troubleshooting, inspect individual service logs with `docker compose … logs --tail=100 app caddy`. Never share environment output or logs that contain credentials.
- To stop application containers without deleting Docker volumes, use `docker compose --env-file .env.production -f compose.prod.yml stop`. This alone does not stop EC2 billing. For permanent teardown, verify the backup and ownership first, then remove the EC2 instance and any no-longer-needed EBS volumes, snapshots, IPs and DNS records individually. Some resources continue billing after an instance stops or is terminated.
