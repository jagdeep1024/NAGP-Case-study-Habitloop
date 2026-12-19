#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

action="${1:-}"
if [[ $# -gt 0 ]]; then shift; fi
config_file=.aws.env
if [[ $# -gt 0 ]]; then
  if [[ $# -ne 2 || "$1" != --config ]]; then printf 'Usage: npm run aws:%s -- [--config FILE]\n' "$action" >&2; exit 2; fi
  config_file="$2"
fi

if [[ "$action" == check ]]; then
  export HABITLOOP_AWS_ACCOUNT=111111111111 AWS_REGION=ap-south-1 AWS_STAGE=demo
  export AWS_DELIVERY_MODE=cloudfront
  export AWS_AVAILABILITY_ZONES=ap-south-1a,ap-south-1b AWS_APP_DOMAIN=fixture.cloudfront.net AWS_CLOUDFRONT_PREFIX_LIST=pl-12345678
  export AWS_IMAGE_TAG=check-only AWS_ENABLE_SIMULATED_PROVIDER=false
elif [[ "$action" =~ ^(bootstrap|delivery|deploy|history|review|destroy)$ ]]; then
  if [[ -f "$config_file" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "$config_file"
    set +a
  fi
  for key in HABITLOOP_AWS_ACCOUNT AWS_REGION AWS_STAGE AWS_AVAILABILITY_ZONES AWS_IMAGE_TAG; do
    if [[ -z "${!key:-}" ]]; then printf 'Set %s in %s. No infrastructure changes made.\n' "$key" "$config_file" >&2; exit 2; fi
  done
  if [[ "$(aws sts get-caller-identity --query Account --output text --region "$AWS_REGION")" != "$HABITLOOP_AWS_ACCOUNT" ]]; then
    printf 'The active AWS credentials do not match HABITLOOP_AWS_ACCOUNT.\n' >&2; exit 2
  fi
else
  printf 'Use check, bootstrap, delivery, deploy, history, review, or destroy.\n' >&2
  exit 2
fi

npm run build -w @habitloop/infra
mkdir -p infra/.lambda
./node_modules/.bin/esbuild backend/src/lambda.ts --bundle --platform=node --target=node24 --format=esm   --banner:js="import {createRequire} from 'node:module'; const require = createRequire(import.meta.url);"   --external:pg-native --outfile=infra/.lambda/index.mjs
cdk=(./node_modules/.bin/cdk --app "node infra/dist/app.js" --no-lookups)
delivery="HabitLoop-${AWS_STAGE}-Delivery"
foundation="HabitLoop-${AWS_STAGE}-Foundation"
migration="HabitLoop-${AWS_STAGE}-Migration"
workloads="HabitLoop-${AWS_STAGE}-Workloads"
stack_output() {
  aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue | [0]" --output text
}
load_delivery() {
  AWS_APP_DOMAIN="$(stack_output "$delivery" ApplicationUrl)"
  AWS_APP_DOMAIN="${AWS_APP_DOMAIN#https://}"
  export AWS_APP_DOMAIN
}
task_run() {
  local task="$1" container_name="$2"
  shift 2
  local cluster subnets security_group invocation status
  cluster="$(stack_output "$migration" Cluster)"
  subnets="$(stack_output "$migration" ApplicationSubnets)"
  security_group="$(stack_output "$migration" ApplicationSecurityGroup)"
  invocation="$(aws ecs run-task --region "$AWS_REGION" --cluster "$cluster" --task-definition "$task" --launch-type FARGATE \
    --network-configuration "awsvpcConfiguration={subnets=[$subnets],securityGroups=[$security_group],assignPublicIp=DISABLED}" \
    "$@" --query 'tasks[0].taskArn' --output text)"
  if [[ -z "$invocation" || "$invocation" == None ]]; then printf 'Task did not start.\n' >&2; exit 1; fi
  aws ecs wait tasks-stopped --region "$AWS_REGION" --cluster "$cluster" --tasks "$invocation"
  status="$(aws ecs describe-tasks --region "$AWS_REGION" --cluster "$cluster" --tasks "$invocation" \
    --query "tasks[0].containers[?name=='$container_name'].exitCode | [0]" --output text)"
  if [[ "$status" != 0 ]]; then printf 'Task failed. Check ECS task logs.\n' >&2; exit 1; fi
}
case "$action" in
  check)
    "${cdk[@]}" synth --quiet
    export AWS_ORIGIN_DOMAIN=origin.example.com AWS_ORIGIN_SECRET_ARN=arn:aws:secretsmanager:ap-south-1:111111111111:secret:fixture
    "${cdk[@]}" synth "$delivery" --quiet
    unset AWS_ORIGIN_DOMAIN AWS_ORIGIN_SECRET_ARN
    export AWS_DELIVERY_MODE=apigateway AWS_APP_DOMAIN=fixture.execute-api.ap-south-1.amazonaws.com
    "${cdk[@]}" synth --quiet
    ;;
  bootstrap)
    "${cdk[@]}" bootstrap "aws://$HABITLOOP_AWS_ACCOUNT/$AWS_REGION"
    ;;
  delivery)
    unset AWS_ORIGIN_DOMAIN AWS_ORIGIN_SECRET_ARN
    "${cdk[@]}" deploy "$delivery" --require-approval never
    load_delivery
    printf 'Viewer origin: https://%s\n' "$AWS_APP_DOMAIN"
    ;;
  deploy)
    docker info >/dev/null
    load_delivery
    "${cdk[@]}" deploy "$foundation" --require-approval never --no-rollback
    repository="$(stack_output "$foundation" Repository)"
    bucket="$(stack_output "$delivery" StaticBucket)"
    aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "${repository%%/*}"
    image="$repository:$AWS_IMAGE_TAG"
    if ! aws ecr describe-images --region "$AWS_REGION" --repository-name "${repository#*/}" \
      --image-ids "imageTag=$AWS_IMAGE_TAG" >/dev/null 2>&1; then
      docker buildx build --platform linux/arm64 --tag "$image" --push .
    fi
    docker pull --platform linux/arm64 "$image"
    release_assets="$(mktemp -d -t habitloop-release)"
    container="$(docker create --platform linux/arm64 "$image")"
    trap 'docker rm "$container" >/dev/null 2>&1 || true; rm -rf "$release_assets"' EXIT
    docker cp "$container:/app/web/build/client/." "$release_assets/"
    if [[ -d "$release_assets/_app/immutable" ]]; then
      aws s3 sync "$release_assets/_app/immutable/" "s3://$bucket/_app/immutable/" --region "$AWS_REGION" --cache-control 'public,max-age=31536000,immutable'
    fi
    if [[ -d "$release_assets/assets" ]]; then
      aws s3 sync "$release_assets/assets/" "s3://$bucket/assets/" --region "$AWS_REGION" --cache-control 'public,max-age=300'
    fi
    "${cdk[@]}" deploy "$migration" --require-approval never
    task_run "$(stack_output "$migration" MigrationTask)" setup
    "${cdk[@]}" deploy "$workloads" --require-approval never --no-rollback
    if [[ "${AWS_DELIVERY_MODE:-cloudfront}" == cloudfront ]]; then
      export AWS_ORIGIN_DOMAIN="$(stack_output "$foundation" OriginDomain)"
      export AWS_ORIGIN_SECRET_ARN="$(stack_output "$foundation" OriginSecretArn)"
      "${cdk[@]}" deploy "$delivery" --require-approval never
    fi
    curl --fail --show-error --silent --retry 12 --retry-delay 5 --retry-all-errors "https://$AWS_APP_DOMAIN/health"
    curl --fail --show-error --silent "https://$AWS_APP_DOMAIN/login" >/dev/null
    printf '\nHabitLoop is serving at https://%s\n' "$AWS_APP_DOMAIN"
    ;;
  history)
    [[ "$AWS_STAGE" == demo && -n "${DEMO_COGNITO_SUBJECT:-}" && -n "${DEMO_TENANT:-}" && -n "${DEMO_HABIT:-}" ]]
    overrides="$(node -e 'console.log(JSON.stringify({containerOverrides:[{name:"history",environment:["DEMO_COGNITO_SUBJECT","DEMO_TENANT","DEMO_HABIT"].map(name=>({name,value:process.env[name]}))}]}))')"
    task_run "$(stack_output "$migration" HistoryTask)" history --overrides "$overrides"
    ;;
  review)
    unset AWS_ORIGIN_DOMAIN AWS_ORIGIN_SECRET_ARN
    load_delivery
    "${cdk[@]}" deploy "$delivery" --require-approval never
    aws s3 cp documentation/review/index.html "s3://$(stack_output "$delivery" StaticBucket)/index.html" --region "$AWS_REGION" --cache-control no-cache
    if [[ "${AWS_DELIVERY_MODE:-cloudfront}" == apigateway ]]; then
      printf 'Review page: https://%s/review\n' "$AWS_APP_DOMAIN"
    fi
    ;;
  destroy)
    [[ "$AWS_STAGE" == demo ]]
    unset AWS_ORIGIN_DOMAIN AWS_ORIGIN_SECRET_ARN
    load_delivery
    "${cdk[@]}" deploy "$delivery" --require-approval never
    "${cdk[@]}" destroy "$workloads" "$migration" "$foundation" --force
    if [[ "${KEEP_REVIEW_DELIVERY:-false}" != true ]]; then
      "${cdk[@]}" destroy "$delivery" --force
    fi
    ;;
esac
