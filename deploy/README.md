# Running Heliowatch on AWS

The collector, API and database run on one small server on AWS. The website runs on Vercel. Terraform builds the AWS side from [aws/main.tf](aws/main.tf) and can remove all of it again.

```mermaid
flowchart LR
    Visitor --> Vercel["<b>Vercel</b><br/>Website"]
    Vercel -->|/api| CloudFront["<b>CloudFront</b><br/>HTTPS and caching"]
    CloudFront --> Server["<b>EC2</b><br/>API, collector, Postgres"]
    Agencies["NASA, NOAA, USGS…"] --> Server
    Server -->|nightly backup| S3
    GitHub["<b>GitHub Actions</b><br/>Test, then deploy"] -->|Systems Manager| Server
```

**Cost:** about $0.60 a day, or $18 a month, while it is up. New AWS accounts come with credits that may cover it. You get an email when a month's costs pass $2, and again at $10.

**The laptop keeps the main record.** AWS starts from a copy of it and collects separately, so removing AWS loses only what AWS collected in the meantime.

## Before the first time

1. Create an AWS account and turn on two-step sign-in.
2. In the AWS console, open IAM and create a user with the `AdministratorAccess` policy. Create an access key for it, for command line use.
3. Install the tools: `winget install Hashicorp.Terraform` and `winget install Amazon.AWSCLI`. Then open a new terminal.
4. Run `aws configure`. Enter the key, and `us-east-2` as the region.
5. Push the latest code to `main`. The server downloads it from GitHub.

## Put it up

Use Git Bash, from the project folder, with the local copy running.

```sh
export MSYS_NO_PATHCONV=1          # stops Git Bash from changing names that start with /
bash deploy/backup.sh --local      # prints the name of the file it saved
```

Create `deploy/aws/terraform.tfvars`, which Git ignores, with your email and that file's name:

```hcl
alert_email = "you@example.com"
history     = "../../backups/hazard-20261224T231839Z.dump"
```

Store the NASA key where only the server can read it. Paste it when the first line waits; nothing will show.

```sh
read -rs KEY
aws ssm put-parameter --name /heliowatch/nasa-api-key --type SecureString --value "$KEY"
```

Then build everything. Terraform lists what it will create and waits for a `yes`.

```sh
cd deploy/aws
terraform init
terraform apply
```

It prints `api_url`. The server needs up to 10 more minutes to install and load the history. To follow along, open the `server_console` address and run `sudo tail -f /var/log/cloud-init-output.log`. It is ready when the log shows the number of `saved reports restored`, `Copied it to S3`, and finally `Heliowatch is running`. Then check it from outside:

```sh
curl -s "$(terraform output -raw api_url)/api/scorecard" | head -c 200    # expect data, not an error
terraform plan                                                           # expect no changes
```

If setup failed, fix the cause, push, and start over with a new server: `terraform apply -replace=aws_instance.server`. Its ID changes, so update `AWS_SERVER` in GitHub if you had set it. A brand new AWS account may have to be verified by AWS support before CloudFront works.

Keep `terraform.tfstate`. It is Terraform's list of what it built, and removing everything depends on it.

### The website

In Vercel, import the GitHub repository and set:

- **Root directory:** `web`
- **Environment variable:** `API_URL`, with the `api_url` from above

The address is fixed when the site is built, so redeploy after changing it.

### Automatic deploys

In the GitHub repository, open Settings → Secrets and variables → Actions → Variables. Add the three values from `terraform output github_variables`. From then on, a push to `main` that passes its tests updates the server. If the new version isn't healthy, the server goes back to the previous one.

## Take it down

1. In GitHub, delete the `AWS_SERVER` variable, so later pushes don't try to deploy.
2. Remove everything, including the backups in S3:

   ```sh
   cd deploy/aws
   terraform destroy
   aws ssm delete-parameter --name /heliowatch/nasa-api-key    # needs the export above in a new terminal
   ```

3. In IAM, delete the access key.

The Vercel site stays up, but without live data.

## If it should stay up for good

Two collectors build two separate histories, which can't be merged. So make AWS the only one: run `docker compose stop poller` on the laptop **before** saving the copy, and leave it stopped.

## The scripts

| Script | Job |
| --- | --- |
| [backup.sh](backup.sh) | Saves the database, checks the copy, and sends it to S3 |
| [restore.sh](restore.sh) | Loads a copy beside the current database, then swaps them. The old one is kept. |
| [update.sh](update.sh) | Backs up, moves to a new version, and goes back if it isn't healthy |
| [aws/boot.sh.tftpl](aws/boot.sh.tftpl) | Sets up a new server |
