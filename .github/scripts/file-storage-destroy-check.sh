#!/usr/bin/env bash
set -euo pipefail

: "${FILE_STORAGE_STACK_NAME:?FILE_STORAGE_STACK_NAME must be set}"

failed=0

leftover=$(aws cloudformation list-stacks --region eu-central-1 \
  --stack-status-filter CREATE_FAILED CREATE_COMPLETE ROLLBACK_FAILED ROLLBACK_COMPLETE \
  DELETE_FAILED DELETE_IN_PROGRESS UPDATE_COMPLETE UPDATE_ROLLBACK_COMPLETE UPDATE_ROLLBACK_FAILED \
  UPDATE_IN_PROGRESS CREATE_IN_PROGRESS ROLLBACK_IN_PROGRESS \
  --query "StackSummaries[?starts_with(StackName, '${FILE_STORAGE_STACK_NAME}')].[StackName,StackStatus]" \
  --output text)
if [ -n "$leftover" ]; then
  echo "::error::Stacks of this run still exist in eu-central-1:"
  echo "$leftover"
  failed=1
fi

edge_failed=$(aws cloudformation list-stacks --region us-east-1 \
  --stack-status-filter DELETE_FAILED \
  --query "StackSummaries[?starts_with(StackName, 'edge-lambda-stack-')].[StackName,StackStatusReason]" \
  --output json)

replicaReason='replicated function|failed to delete: \[[A-Za-z0-9]*CurrentVersion[A-Za-z0-9]*\]'
tolerated=$(jq -r --arg reason "$replicaReason" '.[] | select(.[1] != null and (.[1] | test($reason))) | .[0]' <<<"$edge_failed")
unexpected=$(jq -r --arg reason "$replicaReason" '.[] | select(.[1] == null or (.[1] | test($reason) | not)) | "\(.[0]): \(.[1])"' <<<"$edge_failed")

if [ -n "$tolerated" ]; then
  echo "Lambda@Edge stacks in us-east-1 are in DELETE_FAILED because CloudFront still holds replicas, the integration-cleanup workflow deletes them once CloudFront releases the replicas:"
  echo "$tolerated"
fi

if [ -n "$unexpected" ]; then
  echo "::error::Stacks in us-east-1 failed to delete for another reason:"
  echo "$unexpected"
  failed=1
fi

exit "$failed"
