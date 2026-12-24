# Everything Heliowatch needs on AWS. "terraform apply" builds it and "terraform destroy" removes it.
# Steps and costs are in deploy/README.md.

terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "heliowatch" } }
}

variable "region" {
  default = "us-east-2" # Ohio
}
variable "alert_email" {
  description = "Told when this month's AWS costs pass $2, and again at $10"
}
variable "history" {
  description = "Saved copy of the database to start from, made by deploy/backup.sh"
  validation {
    condition     = fileexists(var.history)
    error_message = "No file there. Make one with: bash deploy/backup.sh --local"
  }
}
variable "github" {
  description = "The repository to run. GitHub's ID numbers stop a later owner of the same name from deploying here."
  default     = { owner = "abdelmagid07", owner_id = 216809844, repo = "GlobeWarden", repo_id = 1509445155 }
}

# ---- Storage: the starting history, then nightly backups. Removed with everything else.

resource "aws_s3_bucket" "store" {
  bucket_prefix = "heliowatch-"
  force_destroy = true # the main record lives on the laptop, so this copy can go
}

resource "aws_s3_bucket_public_access_block" "store" {
  bucket                  = aws_s3_bucket.store.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "store" {
  bucket = aws_s3_bucket.store.id
  rule {
    id     = "old-backups"
    status = "Enabled"
    filter { prefix = "backups/" }
    expiration { days = 90 }
  }
}

resource "aws_s3_object" "history" {
  bucket = aws_s3_bucket.store.id
  key    = "history.dump"
  source = var.history
}

# ---- What the server may do: be managed by Systems Manager, read the history, add backups.

resource "aws_iam_role" "server" {
  name = "heliowatch-server"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "ec2.amazonaws.com" } }]
  })
}

resource "aws_iam_role_policy_attachment" "managed" {
  role       = aws_iam_role.server.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "storage" {
  name = "storage"
  role = aws_iam_role.server.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.store.arn}/history.dump" },
      { Effect = "Allow", Action = "s3:PutObject", Resource = "${aws_s3_bucket.store.arn}/backups/*" },
    ]
  })
}

resource "aws_iam_instance_profile" "server" {
  name = "heliowatch-server"
  role = aws_iam_role.server.name
}

# ---- The server

data "aws_vpc" "default" { default = true }

data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

data "aws_ssm_parameter" "ubuntu" {
  name = "/aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id"
}

# Only CloudFront can reach it. There is no SSH: Systems Manager connects from the inside.
resource "aws_security_group" "server" {
  name_prefix = "heliowatch-"
  description = "Heliowatch API, reachable from CloudFront only"
  vpc_id      = data.aws_vpc.default.id
  ingress {
    description     = "HTTP from CloudFront"
    protocol        = "tcp"
    from_port       = 80
    to_port         = 80
    prefix_list_ids = [data.aws_ec2_managed_prefix_list.cloudfront.id]
  }
  egress {
    description = "Feeds, updates and AWS"
    protocol    = "-1"
    from_port   = 0
    to_port     = 0
    cidr_blocks = ["0.0.0.0/0"]
  }
  lifecycle { create_before_destroy = true }
}

resource "aws_instance" "server" {
  ami                         = data.aws_ssm_parameter.ubuntu.insecure_value
  instance_type               = "t4g.small" # 2 ARM cores, 2 GB of memory
  iam_instance_profile        = aws_iam_instance_profile.server.name
  vpc_security_group_ids      = [aws_security_group.server.id]
  associate_public_ip_address = true
  user_data = templatefile("${path.module}/boot.sh.tftpl", {
    repo   = "https://github.com/${var.github.owner}/${var.github.repo}.git"
    bucket = aws_s3_bucket.store.id
    region = var.region
  })
  root_block_device {
    volume_type = "gp3"
    volume_size = 20
    encrypted   = true
  }
  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1 # so containers can't borrow the server's permissions
  }
  tags       = { Name = "heliowatch" }
  depends_on = [aws_s3_object.history, aws_iam_role_policy.storage, aws_iam_role_policy_attachment.managed]
  lifecycle { ignore_changes = [ami, user_data] } # a newer Ubuntu shouldn't replace a running server
}

# ---- HTTPS and caching, on a free cloudfront.net address

resource "aws_cloudfront_cache_policy" "api" {
  name        = "heliowatch-api"
  min_ttl     = 0
  default_ttl = 0 # the API says how long each answer lasts; without that, nothing is kept
  max_ttl     = 3600
  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = true
    enable_accept_encoding_brotli = true
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    query_strings_config { query_string_behavior = "all" }
  }
}

resource "aws_cloudfront_distribution" "api" {
  comment         = "Heliowatch API"
  enabled         = true
  is_ipv6_enabled = true
  price_class     = "PriceClass_100"
  origin {
    origin_id   = "server"
    domain_name = aws_instance.server.public_dns
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "http-only" # public data, and the server has no certificate of its own
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }
  default_cache_behavior {
    target_origin_id       = "server"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = aws_cloudfront_cache_policy.api.id
    compress               = true
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate { cloudfront_default_certificate = true }
}

# ---- Deploys from GitHub. It proves who it is with a short-lived token, so no AWS password is stored there.

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_ssm_document" "deploy" {
  name            = "heliowatch-deploy"
  document_type   = "Command"
  document_format = "YAML"
  content = yamlencode({
    schemaVersion = "2.2"
    description   = "Move Heliowatch to a commit from main"
    parameters    = { commit = { type = "String", allowedPattern = "^[0-9a-f]{40}$" } }
    mainSteps = [{
      action = "aws:runShellScript"
      name   = "update"
      inputs = { timeoutSeconds = "1200", runCommand = ["bash /opt/heliowatch/deploy/update.sh {{ commit }}"] }
    }]
  })
}

resource "aws_iam_role" "deploy" {
  name = "heliowatch-deploy"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
      Condition = { StringEquals = {
        "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
        "token.actions.githubusercontent.com:sub" = "repo:${var.github.owner}@${var.github.owner_id}/${var.github.repo}@${var.github.repo_id}:ref:refs/heads/main"
      } }
    }]
  })
}

# All it can do is run that one command on that one server, and read the result.
resource "aws_iam_role_policy" "deploy" {
  name = "deploy"
  role = aws_iam_role.deploy.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "ssm:SendCommand", Resource = [aws_ssm_document.deploy.arn, aws_instance.server.arn] },
      { Effect = "Allow", Action = "ssm:GetCommandInvocation", Resource = "*" },
    ]
  })
}

# ---- A warning if this is left running

resource "aws_budgets_budget" "monthly" {
  name         = "heliowatch-monthly"
  budget_type  = "COST"
  time_unit    = "MONTHLY"
  limit_amount = "10"
  limit_unit   = "USD"
  cost_types { include_credit = false } # count what credits are paying for too
  dynamic "notification" {
    for_each = [20, 100]
    content {
      comparison_operator        = "GREATER_THAN"
      notification_type          = "ACTUAL"
      threshold                  = notification.value
      threshold_type             = "PERCENTAGE"
      subscriber_email_addresses = [var.alert_email]
    }
  }
}

output "api_url" {
  description = "Set this as API_URL in Vercel"
  value       = "https://${aws_cloudfront_distribution.api.domain_name}"
}
output "github_variables" {
  description = "Set these in GitHub to turn on automatic deploys"
  value       = { AWS_REGION = var.region, AWS_ROLE = aws_iam_role.deploy.arn, AWS_SERVER = aws_instance.server.id }
}
output "server_console" {
  description = "Opens a terminal on the server, in the browser"
  value       = "https://${var.region}.console.aws.amazon.com/systems-manager/session-manager/${aws_instance.server.id}?region=${var.region}"
}
