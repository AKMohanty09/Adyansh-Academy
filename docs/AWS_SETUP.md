# ADYANSH ACADEMY — AWS Architecture & Setup Guide

ADYANSH ACADEMY runs 100% on **AWS** for media storage, live streaming, and optional RDS PostgreSQL database hosting:

1. **AWS S3 (`AWS_S3_BUCKET`)** — Private object storage for Chapter PDFs (`pdfs/`), uploaded lecture recordings (`videos/`), and auto-recorded AWS IVS HLS streams (`ivs/`).
2. **AWS IVS (Amazon Interactive Video Service)** — Ultra-low-latency live classroom streaming supporting both **Browser Camera/Screen Studio** (`amazon-ivs-web-broadcast`) and **OBS Studio (RTMPS)**, with HLS playback (`hls.js`) and optional private channel playback signing (`AWS_IVS_PLAYBACK_*`).
3. **AWS RDS / Aurora PostgreSQL (`AWS_DATABASE_URL`)** — Managed relational database via SSL `pg.Pool` (with automatic backwards-compatible fallback to Supabase if `AWS_DATABASE_URL` is not yet configured).

---

## 1. Required Environment Variables

Configure these in your server environment / Secrets manager (never expose `AWS_SECRET_ACCESS_KEY`, `AWS_IVS_PLAYBACK_PRIVATE_KEY`, or `AWS_DATABASE_URL` to frontend code):

| Variable | Required For | Notes |
|---|---|---|
| `AWS_REGION` | S3 & IVS | Default `ap-south-1` (Mumbai, lowest latency for India) |
| `AWS_ACCESS_KEY_ID` | S3 & IVS | IAM user / role credentials with scoped S3 + IVS permissions |
| `AWS_SECRET_ACCESS_KEY` | S3 & IVS | IAM secret access key |
| `AWS_S3_BUCKET` | Private PDFs & Videos | Keep **Block All Public Access = ON** |
| `AWS_IVS_REGION` | Live Classes | Defaults to `AWS_REGION` (`ap-south-1` supported for Low-Latency IVS) |
| `AWS_IVS_RECORDING_CONFIG_ARN` | Auto-Record Live Classes | Optional ARN of an IVS Recording Configuration pointing to `AWS_S3_BUCKET` |
| `AWS_IVS_PLAYBACK_KEY_ARN` | Signed Live Playback | Optional ECDSA P-384 Playback Key Pair ARN |
| `AWS_IVS_PLAYBACK_PRIVATE_KEY` | Signed Live Playback | Corresponding PEM private key (`\n`-escaped if single line) |
| `AWS_DATABASE_URL` | AWS RDS PostgreSQL | `postgresql://postgres:<password>@<rds-endpoint>:5432/<dbname>` |
| `AWS_DATABASE_SSL` | AWS RDS PostgreSQL | Defaults to `true` (rejects unauthorized disabled if self-signed unless configured) |

---

## 2. AWS S3 Bucket & CORS Policy

1. Create a private S3 bucket (e.g., `adyansh-academy-media-prod`) in `ap-south-1` with **Block all public access = Enabled**.
2. Add this **CORS configuration** under *Permissions → Cross-origin resource sharing (CORS)* so Admin/Teacher browsers can upload large PDFs and videos directly via presigned `PUT` URLs:

```json
[
  {
    "AllowedHeaders": ["*"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedOrigins": [
      "https://your-production-domain.com",
      "http://localhost:3000"
    ],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

---

## 3. AWS IAM Minimal Policy

Attach a scoped IAM policy to your backend IAM user or ECS/EC2 task role:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "s3:PutObject",
        "s3:GetObject",
        "s3:HeadObject",
        "s3:DeleteObject",
        "s3:ListBucket"
      ],
      "Resource": [
        "arn:aws:s3:::YOUR_BUCKET_NAME",
        "arn:aws:s3:::YOUR_BUCKET_NAME/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": [
        "ivs:CreateChannel",
        "ivs:DeleteChannel",
        "ivs:GetChannel",
        "ivs:GetStream",
        "ivs:StopStream"
      ],
      "Resource": "*"
    }
  ]
}
```

---

## 4. AWS RDS PostgreSQL Setup & Migration from Supabase

1. Provision **Amazon RDS for PostgreSQL (v15 or v16)** or **Aurora PostgreSQL** in `ap-south-1`.
2. Run `/database/aws-rds-schema.sql` against your RDS database using `psql`:
   ```bash
   psql "$AWS_DATABASE_URL" -f database/aws-rds-schema.sql
   ```
3. To migrate existing records from Supabase to AWS RDS without data loss:
   ```bash
   pg_dump "$SUPABASE_DIRECT_DB_URL" --no-owner --no-acl -Fc -f adyansh_backup.dump
   pg_restore --no-owner --no-acl -d "$AWS_DATABASE_URL" adyansh_backup.dump
   ```
4. Set `AWS_DATABASE_URL` in your server environment and verify `AWS RDS PostgreSQL Connected` inside **Admin → Settings → Database Connection**.

---

## 5. Horizontal Scaling (Target: 5 Simultaneous Classes × 5,000 Students)

- **Video Delivery**: AWS IVS distributes HLS segments globally over Amazon's managed edge CDN (`*.playback.live-video.net`), handling 25,000+ concurrent viewers with zero load on your Node.js app servers.
- **Database**: Use Amazon RDS Read Replicas or RDS Proxy in front of PostgreSQL (`AWS_DATABASE_URL`) so multiple Node.js ECS/EC2 tasks share connection pools cleanly.
- **WebSockets & Polls**: Place multiple Node.js containers behind an AWS Application Load Balancer (sticky WebSocket support) backed by Redis Pub/Sub (`UPSTASH_REDIS_REST_URL` / ElastiCache Redis) for cross-instance chat and poll updates. Load-test poll bursts before live high-concurrency classes.
