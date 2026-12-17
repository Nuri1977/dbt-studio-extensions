#!/bin/sh
# Stand-in for a cloud's token check, run by pam_exec for users created
# IDENTIFIED WITH auth_pam_compat AS 'studio-token'. It accepts:
#   - the fixed stand-in token printed by the test's fake gcloud and az
#     programs (STUDIO_TOKEN below);
#   - a token in the shape of an Amazon RDS IAM token for this user:
#     <host>:<port>/?Action=connect&DBUser=<user>&X-Amz-Algorithm=AWS4-HMAC-SHA256
#     &X-Amz-Credential=...%2Frds-db%2Faws4_request&...&X-Amz-Signature=<64 hex>.
#     Only the shape is checked here (no AWS keys): the signature itself is
#     checked by the unit tests against AWS's published examples.
# pam_exec passes at most 512 bytes of the password.
STUDIO_TOKEN='studio-live-token-7f3a'
token=$(tr -d '\000')
[ "$token" = "$STUDIO_TOKEN" ] && exit 0
case "$token" in
  *":"*"/?Action=connect&DBUser=${PAM_USER}&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential="*"%2Frds-db%2Faws4_request&"*"&X-Amz-Signature="*)
    sig=${token##*X-Amz-Signature=}
    case "$sig" in
      *[!0-9a-f]*) exit 1 ;;
    esac
    [ ${#sig} -eq 64 ] && exit 0
    ;;
esac
exit 1
