#!/usr/bin/env bash
set -uo pipefail

max_age_seconds="${MAX_AGE_SECONDS:-86400}"
cutoff=$(($(date +%s) - max_age_seconds))
failed=0

# Seconds since the epoch of an AWS CLI timestamp such as 2026-12-04T16:14:52.482000+00:00
toEpoch='(sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601)'

deleteStack() {
  local region="$1" name="$2"
  echo "Deleting stack $name in $region"
  aws cloudformation delete-stack --region "$region" --stack-name "$name" || return 1
  aws cloudformation wait stack-delete-complete --region "$region" --stack-name "$name"
}

echo "Lambda@Edge stacks in DELETE_FAILED (us-east-1)"
edge_stacks=$(aws cloudformation list-stacks --region us-east-1 --stack-status-filter DELETE_FAILED --output json |
  jq -r '.StackSummaries[] | select(.StackName | startswith("edge-lambda-stack-")) | .StackName')
for stack in $edge_stacks; do
  if deleteStack us-east-1 "$stack"; then
    echo "Deleted $stack"
  else
    echo "::warning::$stack is still not deletable, CloudFront has not dropped the replicas yet"
  fi
done

echo "Integration stacks older than $max_age_seconds seconds (eu-central-1)"
old_stacks=$(aws cloudformation list-stacks --region eu-central-1 \
  --stack-status-filter CREATE_FAILED CREATE_COMPLETE ROLLBACK_FAILED ROLLBACK_COMPLETE \
  DELETE_FAILED UPDATE_COMPLETE UPDATE_ROLLBACK_COMPLETE UPDATE_ROLLBACK_FAILED --output json |
  jq -r --argjson cutoff "$cutoff" "
    .StackSummaries[]
    | select(.StackName | startswith(\"FileStorageInteg\") or startswith(\"ImageOptimizerInteg\"))
    | select((.CreationTime | $toEpoch) < \$cutoff)
    | .StackName")
for stack in $old_stacks; do
  if ! deleteStack eu-central-1 "$stack"; then
    echo "::error::Could not delete $stack"
    failed=1
  fi
done

echo "Leftover log groups of integration stacks"
regions=$(aws ec2 describe-regions --query "Regions[].RegionName" --output text)
for region in $regions; do
  for prefix in /aws/lambda/FileStorageInteg /aws/lambda/ImageOptimizerInteg /aws/lambda/us-east-1.edge-lambda-stack- FileStorageInteg ImageOptimizerInteg; do
    groups=$(aws logs describe-log-groups --region "$region" --log-group-name-prefix "$prefix" --output json |
      jq -r --argjson cutoff "$cutoff" '.logGroups[] | select(.creationTime / 1000 < $cutoff) | .logGroupName')
    while IFS= read -r group; do
      [ -z "$group" ] && continue
      echo "Deleting log group $group in $region"
      aws logs delete-log-group --region "$region" --log-group-name "$group" || failed=1
    done <<<"$groups"
  done
done

echo "Leaked CloudFront key groups (CloudFront rejects deleting a group that a distribution uses)"
key_groups=$(aws cloudfront list-key-groups --output json |
  jq -r --argjson cutoff "$cutoff" "
    (.KeyGroupList.Items // [])[].KeyGroup
    | select(.KeyGroupConfig.Name | startswith(\"FileStorageInteg\") or startswith(\"ImageOptimizerInteg\"))
    | select((.LastModifiedTime | $toEpoch) < \$cutoff)
    | .Id")
for id in $key_groups; do
  etag=$(aws cloudfront get-key-group --id "$id" --query ETag --output text)
  echo "Deleting key group $id"
  aws cloudfront delete-key-group --id "$id" --if-match "$etag" || echo "::warning::Key group $id could not be deleted, it is probably still in use"
done

echo "Leaked CloudFront public keys (CloudFront rejects deleting a key that a key group uses)"
public_keys=$(aws cloudfront list-public-keys --output json |
  jq -r --argjson cutoff "$cutoff" "
    (.PublicKeyList.Items // [])[]
    | select((.CreatedTime | $toEpoch) < \$cutoff)
    | .Id")
for id in $public_keys; do
  etag=$(aws cloudfront get-public-key --id "$id" --query ETag --output text)
  echo "Deleting public key $id"
  aws cloudfront delete-public-key --id "$id" --if-match "$etag" || echo "::warning::Public key $id could not be deleted, it is probably still in use"
done

exit "$failed"
